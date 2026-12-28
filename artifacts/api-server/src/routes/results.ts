
import { Router, type IRouter } from "express";
import { and, eq, sql, asc, isNotNull, isNull } from "drizzle-orm";
import { requireAdmin } from "../middleware/requireAdmin.ts";
import { requireAuth } from "../middleware/requireAuth.ts";
import {
 db,
 gamesTable,
 usersTable,
 questionsTable,
 answersTable,
 gameParticipantsTable,
 cardDrawRoundsTable,
} from "@workspace/db";
import { toJsonSafe } from "../lib/serialize.ts";
import { assertGameOwnership } from "../lib/assertGameOwnership.ts";
import { rankCardDrawStandings } from "../lib/cardDraw.ts";
import { readFinaleQuestionId } from "./cardDrawSetup.ts";


const router: IRouter = Router();


// A Card Draw game is scored over the cards that were played and revealed. A
// card nobody drew is not a missed question, so it is left out of the count
// that accuracy is worked out from. So is a voided prediction card, which
// nobody could score on.
async function countRevealedCards(gameId: number): Promise<number> {
 return db
  .select({ count: sql<number>`count(*)::int` })
  .from(cardDrawRoundsTable)
  .where(and(
   eq(cardDrawRoundsTable.gameId, gameId),
   isNotNull(cardDrawRoundsTable.revealedAt),
   isNull(cardDrawRoundsTable.voidedAt),
  ))
  .then((r) => r[0]?.count ?? 0);
}

// A dare or story card belongs to the player who drew it: nobody else could
// score on it. So in Card Draw each player is counted over the cards everyone
// answered plus the dare and story cards that were their own. Every other
// game counts every player over all of its questions.
async function questionCounter(
 playMode: string,
 gameId: number,
 totalQuestions: number,
): Promise<(userId: number) => number> {
 if (playMode !== "card_draw") return () => totalQuestions;
 const rows = await db
  .select({
   performerUserId: cardDrawRoundsTable.performerUserId,
   count: sql<number>`count(*)::int`,
  })
  .from(cardDrawRoundsTable)
  .where(and(
   eq(cardDrawRoundsTable.gameId, gameId),
   isNotNull(cardDrawRoundsTable.revealedAt),
   isNull(cardDrawRoundsTable.voidedAt),
  ))
  .groupBy(cardDrawRoundsTable.performerUserId);
 const forEveryone = rows.find((row) => row.performerUserId === null)?.count ?? 0;
 const own = new Map(rows.filter((row) => row.performerUserId !== null).map((row) => [row.performerUserId!, row.count]));
 return (userId) => forEveryone + (own.get(userId) ?? 0);
}

// One point per card makes level scores common in Card Draw, so players level
// on points share a rank (1, 1, 3) and there can be more than one winner.
// Every other game keeps its ranks by position.
function rankParticipants<T extends { totalScore: number }>(playMode: string, participants: T[]): number[] {
 if (playMode !== "card_draw") return participants.map((_, i) => i + 1);
 return rankCardDrawStandings(participants.map((p) => ({ totalPoints: p.totalScore }))).map((p) => p.rank);
}


// ─── GET /games/:gameId/results ────────────────────────────────────────────
// Returns leaderboard enriched with per-user correct/total counts


router.get("/games/:gameId/results", requireAuth, async (req, res): Promise<void> => {
 const gameId = parseInt(String(req.params.gameId ?? ""), 10);
 if (isNaN(gameId)) { res.status(400).json({ error: "Invalid gameId" }); return; }

 if (!await assertGameOwnership(req, res, gameId)) return;

 const [game] = await db.select().from(gamesTable).where(eq(gamesTable.id, gameId));
 if (!game) { res.status(404).json({ error: "Game not found" }); return; }
 if (req.session.isAdmin !== true && game.status !== "completed") {
  res.status(409).json({ error: "Results are available after the game is completed" });
  return;
 }

 // Participants ordered by score desc
  const participantRows = await db
  .select({
   id: gameParticipantsTable.id,
   userId: gameParticipantsTable.userId,
   userName: usersTable.name,
   totalScore: gameParticipantsTable.totalScore,
   joinedAt: gameParticipantsTable.joinedAt,
 })
 .from(gameParticipantsTable)
 .innerJoin(usersTable, eq(gameParticipantsTable.userId, usersTable.id))
 .where(eq(gameParticipantsTable.gameId, gameId))
  .orderBy(sql`${gameParticipantsTable.totalScore} DESC`,asc(gameParticipantsTable.joinedAt));

 // Keep legacy duplicate rows from producing multiple ranked entries while
 // the database constraint is being applied.
 const seenUsers = new Set<number>();
 const participants = participantRows.filter((participant) => {
  if (seenUsers.has(participant.userId)) return false;
  seenUsers.add(participant.userId);
  return true;
 });


// Aggregate correct / total per user
const answerStats = await db
 .select({
  userId: answersTable.userId,
  totalAnswered: sql<number>`count(*)::int`,
  correctCount: sql<number>`sum(case when ${answersTable.isCorrect} then 1 else 0 end)::int`,
 })
 .from(answersTable)
 .where(eq(answersTable.gameId, gameId))
 .groupBy(answersTable.userId);


const statsMap = new Map(answerStats.map((s) => [s.userId, s]));


const ranks = rankParticipants(game.playMode, participants);
const enriched = participants.map((p, i) => {
 const stats = statsMap.get(p.userId);
 return {
  ...p,
  rank: ranks[i]!,
  correctCount: stats?.correctCount ?? 0,
      totalAnswered: stats?.totalAnswered ?? 0,
  };
 });


 const totalQuestions = game.playMode === "card_draw"
  ? await countRevealedCards(gameId)
  : await db
  .select({ count: sql<number>`count(*)::int` })
  .from(questionsTable)
  .where(eq(questionsTable.gameId, gameId))
  .then((r) => r[0]?.count ?? 0);


  // What each player's correct count is out of.
  const questionsFor = await questionCounter(game.playMode, gameId, totalQuestions);
  const counted = enriched.map((p) => ({ ...p, totalQuestions: questionsFor(p.userId) }));

  const responseGame = req.session.isAdmin === true
    ? game
    : { ...game, accessCode: null, brief: null };
  res.json(toJsonSafe({ game: responseGame, participants: counted, totalQuestions }));
});


// ─── GET /games/:gameId/questions/stats ────────────────────────────────────
// Per-question analytics: correct count, % who got it right (admin use)


router.get("/games/:gameId/questions/stats", requireAdmin, async (req, res):Promise<void> => {
 const gameId = parseInt(String(req.params.gameId ?? ""), 10);
 if (isNaN(gameId)) { res.status(400).json({ error: "Invalid gameId" }); return; }

 if (!await assertGameOwnership(req, res, gameId)) return;

 const questions = await db
  .select({
      id: questionsTable.id,
      questionText: questionsTable.questionText,
      questionType: questionsTable.questionType,
  points: questionsTable.points,
  orderIndex: questionsTable.orderIndex,
 })
 .from(questionsTable)
 .where(eq(questionsTable.gameId, gameId))
 // id breaks orderIndex ties so results match the in-game question order.
 .orderBy(asc(questionsTable.orderIndex), asc(questionsTable.id))
 // A Card Draw deck's grand finale is never answered or scored: it has no statistics.
 .then(async (rows) => {
  const finaleQuestionId = await readFinaleQuestionId(gameId);
  return rows.filter((row) => row.id !== finaleQuestionId);
 });


const answerStats = await db
 .select({
  questionId: answersTable.questionId,
  totalAnswered: sql<number>`count(*)::int`,
  correctCount: sql<number>`sum(case when ${answersTable.isCorrect} then 1 else 0 end)::int`,
 })
 .from(answersTable)
 .where(eq(answersTable.gameId, gameId))
 .groupBy(answersTable.questionId);


const statsMap = new Map(answerStats.map((s) => [s.questionId, s]));

// Player names who answered each question (used to seed live host views),
// with what each one submitted (the host's live "Player answers" list).
const answeredRows = await db
 .select({
  questionId: answersTable.questionId,
  userName: usersTable.name,
  userAnswer: answersTable.userAnswer,
  isCorrect: answersTable.isCorrect,
 })
 .from(answersTable)
 .innerJoin(usersTable, eq(answersTable.userId, usersTable.id))
 .where(eq(answersTable.gameId, gameId))
 .orderBy(asc(answersTable.answeredAt));

const answeredByMap = new Map<number, string[]>();
const playerAnswersMap = new Map<number, { playerName: string; answer: string; isCorrect: boolean }[]>();
for (const row of answeredRows) {
 const list = answeredByMap.get(row.questionId) ?? [];
 if (!list.includes(row.userName)) list.push(row.userName);
 answeredByMap.set(row.questionId, list);
 // Blank rows are skips, not answers — the player still shows as not answered.
 if (row.userAnswer === "") continue;
 const playerAnswers = playerAnswersMap.get(row.questionId) ?? [];
 playerAnswers.push({ playerName: row.userName, answer: row.userAnswer, isCorrect: row.isCorrect });
 playerAnswersMap.set(row.questionId, playerAnswers);
}

// Distribution of submitted answers per question. Feeds the most-chosen wrong
// answer (results screens) and the live answer breakdown (host live screens).
const answerDistribution = await db
 .select({
  questionId: answersTable.questionId,
  userAnswer: answersTable.userAnswer,
  isCorrect: answersTable.isCorrect,
  count: sql<number>`count(*)::int`,
 })
 .from(answersTable)
 .where(eq(answersTable.gameId, gameId))
 .groupBy(answersTable.questionId, answersTable.userAnswer, answersTable.isCorrect)
 .orderBy(sql`count(*) DESC`, asc(answersTable.userAnswer));

const wrongMap = new Map<number, { answer: string; count: number }>();
const breakdownMap = new Map<number, { answer: string; count: number; isCorrect: boolean }[]>();
const ANSWER_BREAKDOWN_LIMIT = 8;
for (const row of answerDistribution) {
 if (!row.isCorrect) {
  const existing = wrongMap.get(row.questionId);
  if (!existing || row.count > existing.count) {
   wrongMap.set(row.questionId, { answer: row.userAnswer, count: row.count });
  }
 }
 // Blank rows are skips, not answers — they never appear in the breakdown.
 if (row.userAnswer === "") continue;
 const list = breakdownMap.get(row.questionId) ?? [];
 if (list.length < ANSWER_BREAKDOWN_LIMIT) {
  list.push({ answer: row.userAnswer, count: row.count, isCorrect: row.isCorrect });
  breakdownMap.set(row.questionId, list);
 }
}

const result = questions.map((q) => {
 const s = statsMap.get(q.id);
 const totalAnswered = s?.totalAnswered ?? 0;
 const correctCount = s?.correctCount ?? 0;
 const wrong = wrongMap.get(q.id);
 return {
  ...q,
      totalAnswered,
      correctCount,
  answeredBy: answeredByMap.get(q.id) ?? [],
  percentCorrect: totalAnswered > 0 ? Math.round((correctCount / totalAnswered) * 100) :null,
  mostChosenWrong: wrong ? { answer: wrong.answer, count: wrong.count } : null,
  answerBreakdown: breakdownMap.get(q.id) ?? [],
  playerAnswers: playerAnswersMap.get(q.id) ?? [],
  };
 });


 res.json(result);
});


// ─── GET /games/:gameId/results/export.csv ─────────────────────────────────
// CSV download for admin


router.get("/games/:gameId/results/export.csv", requireAdmin, async (req, res):Promise<void> => {
 const gameId = parseInt(req.params["gameId"] as string ?? "", 10);
 if (isNaN(gameId)) { res.status(400).json({ error: "Invalid gameId" }); return; }


 const [game] = await db.select().from(gamesTable).where(eq(gamesTable.id, gameId));
 if (!game) { res.status(404).json({ error: "Game not found" }); return; }

 if (!await assertGameOwnership(req, res, gameId)) return;

 const participantRows = await db
  .select({
      userId: gameParticipantsTable.userId,
      userName: usersTable.name,
      totalScore: gameParticipantsTable.totalScore,
  })
 .from(gameParticipantsTable)
 .innerJoin(usersTable, eq(gameParticipantsTable.userId, usersTable.id))
 .where(eq(gameParticipantsTable.gameId, gameId))
 .orderBy(sql`${gameParticipantsTable.totalScore} DESC`);

 const seenUsers = new Set<number>();
 const participants = participantRows.filter((participant) => {
  if (seenUsers.has(participant.userId)) return false;
  seenUsers.add(participant.userId);
  return true;
 });


const answerStats = await db
 .select({
  userId: answersTable.userId,
  totalAnswered: sql<number>`count(*)::int`,
  correctCount: sql<number>`sum(case when ${answersTable.isCorrect} then 1 else 0 end)::int`,
 })
 .from(answersTable)
 .where(eq(answersTable.gameId, gameId))
 .groupBy(answersTable.userId);


const totalQuestions = game.playMode === "card_draw"
 ? await countRevealedCards(gameId)
 : await db
 .select({ count: sql<number>`count(*)::int` })
 .from(questionsTable)
 .where(eq(questionsTable.gameId, gameId))
 .then((r) => r[0]?.count ?? 0);


const statsMap = new Map(answerStats.map((s) => [s.userId, s]));
const ranks = rankParticipants(game.playMode, participants);
// What each player's correct count is out of.
const questionsFor = await questionCounter(game.playMode, gameId, totalQuestions);


const escapeCsv = (v: string | number) => {
  let s = String(v);
  // Prevent CSV formula injection: prefix cells that start with a spreadsheet
  // formula trigger character with a tab so spreadsheet apps treat the value
  // as plain text (OWASP CSV Injection guidance).
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `\t${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
};
 const header = ["Rank", "Player Name", "Total Score", "Correct", "Total Questions","Accuracy %"].map(escapeCsv).join(",");
 const rows = participants.map((p, i) => {
  const s = statsMap.get(p.userId);
  const correct = s?.correctCount ?? 0;
  const playerQuestions = questionsFor(p.userId);
  const accuracy = playerQuestions > 0 ? Math.round((correct / playerQuestions) * 100) : 0;
  return [ranks[i]!, p.userName, p.totalScore, correct, playerQuestions,accuracy].map(escapeCsv).join(",");
 });


 const csv = [header, ...rows].join("\n");
 const filename = `${game.topic.replace(/[^a-z0-9]/gi, "_")}_results.csv`;


 res.setHeader("Content-Type", "text/csv");
 res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
 res.send(csv);
});


export default router;



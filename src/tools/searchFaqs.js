import { z } from 'zod';
import { needsClarification } from '../errors.js';
import { textArg } from './shared.js';

/**
 * FAQ search: plain keyword matching, chosen because it is predictable,
 * explainable and good enough for 24 entries. No embeddings, no fuzzy
 * guessing: if nothing clearly matches we return an empty list, because
 * a confident-sounding wrong FAQ is worse than "no answer found".
 */

const STOPWORDS = new Set(
  (
    'a an the is are am was were be been do does did i my me we our you your can could ' +
    'how what when where which who whom why will would should shall may might to of in on ' +
    'for at by with from there here it its this that these those and or if so as get got ' +
    'about much many any some has have had please tell know want need us he she his her ' +
    'they their them than then just also into out up'
  ).split(' '),
);

// A few everyday words mapped onto the vocabulary the FAQs use. Kept short
// and specific: broad synonyms ("cost" -> "payment") would return answers
// to a different question.
const SYNONYMS = {
  move: 'reschedule',
  shift: 'reschedule',
  postpone: 'reschedule',
  rearrange: 'reschedule',
  holiday: 'break',
  holidays: 'break',
  vacation: 'break',
  christmas: 'break',
  program: 'programme',
  programs: 'programme',
  duration: 'long',
  minutes: 'long',
  reach: 'contact',
};

const QUESTION_WEIGHT = 3; // a word in the question is strong evidence
const ANSWER_WEIGHT = 1; // a word only in the answer is weak evidence
const MIN_SCORE = QUESTION_WEIGHT; // at least one question word, or three answer words
// Share of the query's meaningful words an FAQ must contain. Without it,
// one generic word ("parents") out of a long, unrelated query is enough
// to return an FAQ that does not answer it. A third, not a half, so that
// "holidays at new year" (1 of 3 words) still finds the winter break.
const MIN_COVERAGE = 1 / 3;
const MAX_RESULTS = 3;

/** Very small suffix stripper so "sessions"/"session", "rescheduling"/"reschedule" meet. */
function stem(word) {
  if (word.length <= 4) return word;
  let base = word;
  if (base.endsWith('ing')) base = base.slice(0, -3);
  else if (base.endsWith('ed')) base = base.slice(0, -2);
  else if (base.endsWith('es')) base = base.slice(0, -2);
  else if (base.endsWith('s') && !base.endsWith('ss')) base = base.slice(0, -1);
  if (base.endsWith('e') && base.length > 3) base = base.slice(0, -1);
  return base;
}

/**
 * Splits text into distinct, meaningful, stemmed words.
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text) {
  const words = String(text)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => SYNONYMS[word] || word)
    .filter((word) => !STOPWORDS.has(word))
    .map(stem);
  return [...new Set(words)];
}

/**
 * Keeps only the most recently updated FAQ for each distinct question.
 *
 * faqs.json has two versions of "How do I reschedule a session?" (F002
 * from 2025 says 24h notice / 2 a month; F017 from 2026 says 12h / 3) and
 * two of "What is the refund policy?" (F003, F018). The older answers are
 * superseded, so returning them would give the user a wrong rule.
 */
export function latestVersions(faqs) {
  const newestByQuestion = new Map();
  for (const faq of faqs) {
    const key = tokenize(faq.question).join(' ');
    const current = newestByQuestion.get(key);
    if (!current || faq.updated_at > current.updated_at) newestByQuestion.set(key, faq);
  }
  return faqs.filter((faq) => newestByQuestion.get(tokenize(faq.question).join(' ')) === faq);
}

/**
 * Scores FAQs against a query and returns the clearly relevant ones,
 * best first.
 *
 * @param {string} query
 * @param {object[]} faqs - Already filtered to what the caller may see.
 * @returns {object[]}
 */
export function rankFaqs(query, faqs) {
  const queryWords = tokenize(query);
  const scored = faqs.map((faq) => {
    const questionWords = new Set(tokenize(faq.question));
    const answerWords = new Set(tokenize(faq.answer));
    let score = 0;
    let matchedWords = 0;
    for (const word of queryWords) {
      if (questionWords.has(word)) {
        score += QUESTION_WEIGHT;
        matchedWords += 1;
      } else if (answerWords.has(word)) {
        score += ANSWER_WEIGHT;
        matchedWords += 1;
      }
    }
    const coverage = queryWords.length > 0 ? matchedWords / queryWords.length : 0;
    return { faq, score: coverage >= MIN_COVERAGE ? score : 0 };
  });

  const topScore = Math.max(0, ...scored.map((s) => s.score));
  // Anything far weaker than the best match is noise ("mentor" alone
  // matching "Can I change my mentor?" when asked about session length).
  const threshold = Math.max(MIN_SCORE, topScore / 2);

  return scored
    .filter((s) => s.score >= threshold)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.faq.updated_at.localeCompare(a.faq.updated_at) ||
        a.faq.faq_id.localeCompare(b.faq.faq_id),
    )
    .slice(0, MAX_RESULTS)
    .map((s) => s.faq);
}

/** Internal FAQs (coach discount limits, escalation SLA) are staff-only. */
function visibleTo(caller, faq) {
  if (faq.audience === 'all') return true;
  return faq.audience === 'internal' && caller.role === 'coach';
}

export default {
  name: 'search_faqs',
  description: [
    'Search the Alcovia programme FAQs (sessions, rescheduling rules, refunds, payments, breaks, workshops, app, support, privacy).',
    'Use for general programme questions, not for a specific student\'s data. Pass the user\'s question as `query`.',
    'Results are best match first and include updated_at; only the current version of each answer is returned.',
    'An empty `results` list means no FAQ answers the question: say you do not know and suggest asking the coach, rather than answering from general knowledge.',
    'Errors: needs_clarification if the query has no searchable words.',
  ].join(' '),
  args: z.strictObject({
    query: textArg(300, 'The question to look up, in natural language, e.g. "how long is a mentor session".'),
  }),

  run({ store, caller, args }) {
    if (tokenize(args.query).length === 0) {
      throw needsClarification(
        'The query has no searchable words. Ask the user what topic they want to know about.',
      );
    }

    const candidates = latestVersions(store.data.faqs.filter((faq) => visibleTo(caller, faq)));
    const results = rankFaqs(args.query, candidates).map((faq) => ({
      faq_id: faq.faq_id,
      question: faq.question,
      answer: faq.answer,
      updated_at: faq.updated_at,
    }));

    return { results };
  },
};

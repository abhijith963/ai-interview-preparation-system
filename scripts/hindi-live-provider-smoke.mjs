// Explicit provider check with synthetic data; may incur provider charges. No database is used.
import assert from 'node:assert/strict';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { buildQuestionContext, getRoleProfile, selectQuestionTarget, validateEvaluation, validateGeneratedQuestion } from '../apps/api/src/modules/interviews/interview.policy.js';

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('Configure a provider key before running this optional check.');
const ai = createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: environment.GROQ_MAX_RETRIES, model: environment.GROQ_MODEL });
const role = getRoleProfile('backend-developer');
const interview = { items: [], resumeClaims: [], currentDifficulty: 'MEDIUM', practiceStyle: 'NEUTRAL', language: 'hi', questionCount: 10 };
const target = selectQuestionTarget({ interview, role });
const questionContext = buildQuestionContext({ interview, role, target });
const question = validateGeneratedQuestion({ context: questionContext, output: await ai.generateQuestion(questionContext) });
const answerText = 'मैं साझा स्थिति की पहचान करता हूँ और उस पर mutex या atomic operations का उपयोग करता हूँ। मैं साझा डेटा को सीमित रखता हूँ और race conditions तथा deadlocks के लिए concurrent परीक्षण करता हूँ।';
const context = { language: 'hi', answerText, question: { ...question, resumeClaim: null }, role: { id: role.id, label: role.label, domain: role.domain } };
const rawEvaluation = await ai.evaluateAnswer(context);
const nonHindiFields = Object.entries(rawEvaluation.dimensionEvidence).filter(([, value]) => !/\p{Script=Devanagari}/u.test(value)).map(([key]) => key);
if (nonHindiFields.length) console.log(JSON.stringify({ nonHindiDimensionFields: nonHindiFields }));
const evaluation = validateEvaluation({ context, output: rawEvaluation });
const starAnswer = 'हमारी टीम के पास कम समय था। मेरी जिम्मेदारी परीक्षण योजना थी। मैंने जरूरी परीक्षण स्वचालित किए। हम समय पर पहुंचे और तीन त्रुटियाँ पहले मिल गईं।';
const star = await ai.evaluateStarAnswer({ language: 'hi', questionText: 'ऐसा समय बताइए जब आपने समय सीमा पर टीम की मदद की।', answerText: starAnswer, roundType: 'BEHAVIORAL' });
assert.match(question.questionText, /\p{Script=Devanagari}/u);
assert.match(Object.values(evaluation.dimensionEvidence).join(' '), /\p{Script=Devanagari}/u);
assert.match(star.overallAdvice.join(' '), /\p{Script=Devanagari}/u);
console.log('Live provider: a synthetic Hindi question, direct answer evaluation and STAR feedback passed validation.');

import { ROLE_PROFILES } from '@ai-interview/shared';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthProvider } from '../auth/AuthProvider.jsx';
import { routeObjects } from './router.jsx';

const testUser = {
  consent: { acceptedAt: '2026-08-21T10:00:00.000Z', version: 'mvp-v1' },
  displayName: 'Interview Student',
  email: 'student@example.com',
  id: 'user-1',
  selectedRoleId: 'backend-developer',
};

const role = {
  domain: 'Web Backend and API Development',
  id: 'backend-developer',
  label: 'Backend Developer',
};

const firstQuestion = {
  difficulty: 'MEDIUM',
  id: 'question-1',
  isResumeBased: false,
  position: 1,
  primaryCategoryId: 'http-api-design',
  primarySkillId: 'rest',
  questionText: 'How would you design validation and errors for a REST API?',
  questionType: 'ROLE_DOMAIN',
  secondarySkillIds: [],
};

const secondQuestion = {
  ...firstQuestion,
  id: 'question-2',
  position: 2,
  primarySkillId: 'data-modeling',
  questionText: 'How would you model data for a course registration API?',
};

const evaluation = {
  answerScore: 80,
  difficultyTransition: {
    decision: 'HOLD',
    evidenceSource: 'SESSION',
    from: 'MEDIUM',
    reason: 'Two signals are not available yet.',
    to: 'MEDIUM',
    windowSignals: [80],
  },
  dimensionEvidence: {
    communicationClarity: 'Clear written explanation.',
    logicalStructure: 'Coherent sequence.',
    professionalCertainty: 'Appropriately decisive written presentation.',
    responseRelevance: 'Directly relevant.',
    technicalAccuracy: 'Technically correct.',
  },
  dimensionScores: {
    communicationClarity: 4,
    logicalStructure: 4,
    professionalCertainty: 4,
    responseRelevance: 4,
    technicalAccuracy: 4,
  },
  improvementAdvice: ['Include one concrete response example.'],
  missingOrIncorrectPoints: ['Mention a consistent error envelope.'],
  performanceSignal: 80,
  questionId: 'question-1',
  questionPosition: 1,
  resumeConsistency: { claim: null, explanation: null, status: 'NOT_APPLICABLE' },
  strengths: ['Explains validation clearly.'],
};

const session = (overrides = {}) => ({
  answeredCount: 0,
  currentDifficulty: 'MEDIUM',
  id: 'interview-1',
  mode: 'TEXT',
  questionCount: 10,
  role,
  status: 'AWAITING_ANSWER',
  useResume: false,
  ...overrides,
});

const response = (data, status = 200) => ({
  json: async () => (status >= 400 ? { error: data } : { data }),
  ok: status >= 200 && status < 300,
  status,
});

const requestDetails = (input, options = {}) => ({
  method: options.method ?? 'GET',
  path: new URL(input).pathname.replace('/api/v1', ''),
});

const renderAt = (path) => {
  const router = createMemoryRouter(routeObjects, { initialEntries: [path] });
  render(
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>,
  );
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Phase 3 interview pages', () => {
  it('offers guarded recovery for a processing interview', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const req = requestDetails(input, options);
      if (req.path === '/me') return response({ user: testUser });
      if (req.path === '/interviews/interview-1' && req.method === 'GET') return response({ currentQuestion: null, error: null, lastEvaluation: null, session: session({ status: 'GENERATING_QUESTION' }) });
      if (req.path === '/interviews/interview-1/retry' && req.method === 'POST') return response({ evaluation: null, nextQuestion: firstQuestion, session: session() });
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    }));
    const user = userEvent.setup();
    renderAt('/interviews/interview-1');
    expect(await screen.findByText(/recover the saved step after 10 minutes/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Recover interrupted step' }));
    expect(await screen.findByText(firstQuestion.questionText)).toBeInTheDocument();
  });
  it('starts a Hindi interview and explains spoken-audio limitations', async () => {
    const hindiQuestion = { ...firstQuestion, questionText: 'अनुरोध की जाँच कैसे करेंगे?' };
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const req = requestDetails(input, options);
      if (req.path === '/me') return response({ user: testUser });
      if (req.path === '/roles') return response({ roles: ROLE_PROFILES });
      if (req.path === '/resume') return response({ resume: null });
      if (req.path === '/interviews/capabilities') return response({ languages: ['en', 'hi'] });
      if (req.path === '/interviews' && req.method === 'POST') {
        expect(JSON.parse(options.body).language).toBe('hi');
        return response({ currentQuestion: hindiQuestion, error: null, lastEvaluation: null, session: session({ language: 'hi' }) }, 201);
      }
      if (req.path === '/interviews/interview-1') return response({ currentQuestion: hindiQuestion, error: null, lastEvaluation: null, session: session({ language: 'hi' }) });
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    }));
    const browser = userEvent.setup();
    renderAt('/interviews/new');
    expect(await screen.findByText(/Starting an interview can use AI-provider requests/i)).toBeInTheDocument();
    await browser.selectOptions(await screen.findByLabelText('Interview language'), 'hi');
    expect(screen.getByText(/Hindi voice must be installed/)).toBeInTheDocument();
    await browser.click(screen.getByRole('button', { name: 'Start 10-question interview' }));
    expect(await screen.findByText('अनुरोध की जाँच कैसे करेंगे?')).toBeInTheDocument();
    expect(screen.getByText(/Live interview.*Hindi/)).toBeInTheDocument();
  });
  it('starts a behavioral round and displays separate STAR feedback', async () => {
    const behavioral = { ...firstQuestion, questionType: 'BEHAVIORAL', roundType: 'BEHAVIORAL', primarySkillId: 'behavioral', questionText: 'Tell me about a time you worked with a team.' };
    const starPart = { status: 'NOT_FOUND', evidenceQuote: null, improvement: 'Add a concrete example.' };
    const star = { kind: 'STAR', questionRelevance: { status: 'NOT_CLEAR', explanation: 'Connect it to the question.' }, star: { situation: starPart, task: starPart, action: starPart, result: starPart }, overallAdvice: ['Use a specific example.'] };
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const req = requestDetails(input, options);
      if (req.path === '/me') return response({ user: testUser });
      if (req.path === '/roles') return response({ roles: ROLE_PROFILES });
      if (req.path === '/resume') return response({ resume: null });
      if (req.path === '/interviews/capabilities') return response({ roundPacks: true });
      if (req.path === '/interviews' && req.method === 'POST') {
        expect(JSON.parse(options.body)).toMatchObject({ roundPack: 'BEHAVIORAL', practiceStyle: 'SUPPORTIVE' });
        return response({ currentQuestion: behavioral, error: null, lastEvaluation: null, session: session({ roundPack: 'BEHAVIORAL' }) }, 201);
      }
      if (req.path === '/interviews/interview-1') return response({ currentQuestion: behavioral, error: null, lastEvaluation: null, session: session({ roundPack: 'BEHAVIORAL' }) });
      if (req.path === '/interviews/interview-1/answers') return response({ evaluation: star, nextQuestion: behavioral, session: session({ roundPack: 'BEHAVIORAL', answeredCount: 1 }) });
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    }));
    const browser = userEvent.setup();
    renderAt('/interviews/new');
    await browser.selectOptions(await screen.findByLabelText('Interview rounds'), 'BEHAVIORAL');
    await browser.selectOptions(screen.getByLabelText('Interviewer style'), 'SUPPORTIVE');
    await browser.click(screen.getByRole('button', { name: 'Start 10-question interview' }));
    await browser.type(await screen.findByLabelText('Your written answer'), 'I worked with my team on a project.');
    await browser.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(await screen.findByRole('heading', { name: 'Your STAR feedback' })).toBeInTheDocument();
    expect(screen.getByText('Use a specific example.')).toBeInTheDocument();
    expect(screen.getByText('Connection is not clear:')).toBeInTheDocument();
    expect(screen.queryByText(/Score:.*100/)).not.toBeInTheDocument();
  });
  it('opts into a text conversation, follows up, and evaluates once', async () => {
    let turnCount = 0;
    const fetchMock = vi.fn(async (input, options) => {
      const req = requestDetails(input, options);
      if (req.path === '/me') return response({ user: testUser });
      if (req.path === '/roles') return response({ roles: ROLE_PROFILES });
      if (req.path === '/resume') return response({ resume: null });
      if (req.path === '/interviews/capabilities') return response({ textConversation: true });
      if (req.path === '/interviews' && req.method === 'POST') {
        expect(JSON.parse(options.body).conversationEnabled).toBe(true);
        return response({ currentQuestion: firstQuestion, error: null, lastEvaluation: null, session: session({ conversationEnabled: true }) }, 201);
      }
      if (req.path === '/interviews/interview-1') return response({ currentQuestion: firstQuestion, error: null, lastEvaluation: null, session: session({ conversationEnabled: true }) });
      if (req.path === '/interviews/interview-1/conversation' && req.method === 'GET') {
        const turns = turnCount ? [{ answerText: 'First answer', interviewerText: 'Can you give an example?', decision: 'ASK_FOLLOW_UP' }] : [];
        return response({ status: turnCount >= 2 ? 'READY_TO_COMMIT' : 'READY', turns, pending: null });
      }
      if (req.path.endsWith('/conversation/turns')) { turnCount += 1; return response({ decision: turnCount === 1 ? 'ASK_FOLLOW_UP' : 'ACCEPT_AND_SCORE', interviewerText: turnCount === 1 ? 'Can you give an example?' : null }); }
      if (req.path.endsWith('/conversation/commit')) return response({ evaluation, nextQuestion: secondQuestion, session: session({ conversationEnabled: true, answeredCount: 1 }) });
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();
    renderAt('/interviews/new');
    await browser.click(await screen.findByLabelText(/Enable conversational follow-ups/));
    await browser.click(screen.getByRole('button', { name: 'Start 10-question interview' }));
    await browser.type(await screen.findByLabelText('Your answer'), 'First answer');
    await browser.click(screen.getByRole('button', { name: 'Send answer' }));
    await screen.findByText('Can you give an example?', { exact: false });
    await browser.type(screen.getByLabelText('Your answer'), 'A concrete example');
    await browser.click(screen.getByRole('button', { name: 'Send answer' }));
    await browser.click(await screen.findByRole('button', { name: 'Evaluate answer' }));
    expect(await screen.findByText('Score: 80/100')).toBeInTheDocument();
  });
  it('starts a role-only interview from setup and opens the generated first question', async () => {
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/roles') return response({ roles: ROLE_PROFILES });
      if (request.path === '/resume') return response({ resume: null });
      if (request.path === '/interviews' && request.method === 'POST') {
        expect(JSON.parse(options.body)).toEqual({
          mode: 'TEXT',
          mediaConsent: { camera: false, microphone: false },
          roleId: 'backend-developer',
          useResume: false,
        });
        return response({
          currentQuestion: firstQuestion,
          error: null,
          lastEvaluation: null,
          session: session(),
        }, 201);
      }
      if (request.path === '/interviews/interview-1') {
        return response({
          currentQuestion: firstQuestion,
          error: null,
          lastEvaluation: null,
          session: session(),
        });
      }
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();

    renderAt('/interviews/new');
    await browser.click(
      await screen.findByRole('button', { name: 'Start 10-question interview' }),
    );
    expect(await screen.findByText(firstQuestion.questionText)).toBeInTheDocument();
  });

  it('requires microphone consent and starts Voice mode with the expected payload', async () => {
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/roles') return response({ roles: ROLE_PROFILES });
      if (request.path === '/resume') return response({ resume: null });
      if (request.path === '/interviews' && request.method === 'POST') {
        expect(JSON.parse(options.body)).toEqual({
          mediaConsent: { camera: false, microphone: true },
          mode: 'VOICE',
          roleId: 'backend-developer',
          useResume: false,
        });
        return response({
          currentQuestion: firstQuestion,
          error: null,
          lastEvaluation: null,
          session: session({ mode: 'VOICE' }),
        }, 201);
      }
      if (request.path === '/interviews/interview-1') {
        return response({
          currentQuestion: firstQuestion,
          error: null,
          lastEvaluation: null,
          session: session({ mode: 'VOICE' }),
        });
      }
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();

    renderAt('/interviews/new');
    await browser.click(await screen.findByRole('radio', { name: /Voice interview/i }));
    const start = screen.getByRole('button', { name: 'Start 10-question interview' });
    expect(start).toBeDisabled();
    await browser.click(screen.getByRole('checkbox', { name: /Allow microphone/i }));
    expect(start).toBeEnabled();
    await browser.click(start);
    expect(await screen.findByText(firstQuestion.questionText)).toBeInTheDocument();
  });

  it('shows both consent controls and starts Video mode with camera and microphone consent', async () => {
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/roles') return response({ roles: ROLE_PROFILES });
      if (request.path === '/resume') return response({ resume: null });
      if (request.path === '/interviews' && request.method === 'POST') {
        expect(JSON.parse(options.body)).toEqual({
          mediaConsent: { camera: true, microphone: true },
          mode: 'VIDEO',
          roleId: 'backend-developer',
          useResume: false,
        });
        return response({
          currentQuestion: firstQuestion,
          error: null,
          lastEvaluation: null,
          session: session({ mode: 'VIDEO' }),
        }, 201);
      }
      if (request.path === '/interviews/interview-1') {
        return response({
          currentQuestion: firstQuestion,
          error: null,
          lastEvaluation: null,
          session: session({ mode: 'VIDEO' }),
        });
      }
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();

    renderAt('/interviews/new');
    await browser.click(await screen.findByRole('radio', { name: /Video interview/i }));
    const microphone = screen.getByRole('checkbox', { name: /Allow microphone/i });
    const camera = screen.getByRole('checkbox', { name: /Allow camera/i });
    const start = screen.getByRole('button', { name: 'Start 10-question interview' });
    expect(start).toBeDisabled();
    await browser.click(microphone);
    expect(start).toBeDisabled();
    await browser.click(camera);
    expect(start).toBeEnabled();
    await browser.click(start);
    expect(await screen.findByText(firstQuestion.questionText)).toBeInTheDocument();
  });

  it('submits a live answer, shows structured feedback, and continues', async () => {
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/interviews/interview-1' && request.method === 'GET') {
        return response({
          currentQuestion: firstQuestion,
          error: null,
          lastEvaluation: null,
          session: session(),
        });
      }
      if (
        request.path === '/interviews/interview-1/answers' &&
        request.method === 'POST'
      ) {
        expect(options.headers.get('Idempotency-Key')).toBeTruthy();
        return response({
          evaluation,
          nextQuestion: secondQuestion,
          session: session({ answeredCount: 1 }),
        });
      }
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();

    renderAt('/interviews/interview-1');
    expect(await screen.findByText(firstQuestion.questionText)).toBeInTheDocument();
    await browser.type(
      screen.getByLabelText('Your written answer'),
      'Validate input at the boundary and return a consistent safe error envelope.',
    );
    await browser.click(screen.getByRole('button', { name: 'Submit answer' }));

    expect(await screen.findByRole('heading', { name: 'Score: 80/100' })).toBeInTheDocument();
    expect(screen.getAllByText('Professional Certainty').length).toBeGreaterThan(0);
    expect(screen.getByText('Explains validation clearly.')).toBeInTheDocument();
    await browser.click(screen.getByRole('button', { name: 'Continue to next question' }));
    expect(await screen.findByText(secondQuestion.questionText)).toBeInTheDocument();
    expect(screen.getByText('Question 2 of 10')).toBeInTheDocument();
  });

  it.each(['VOICE', 'VIDEO'])('submits a typed fallback in %s mode without recording metadata', async (mode) => {
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/interviews/interview-1' && request.method === 'GET') {
        return response({ currentQuestion: firstQuestion, error: null, lastEvaluation: null, session: session({ mode }) });
      }
      if (request.path === '/interviews/interview-1/answers' && request.method === 'POST') {
        const body = JSON.parse(options.body);
        expect(body).toMatchObject({ answerText: 'Typed fallback answer', source: 'TYPED' });
        expect(body).not.toHaveProperty('durationMs');
        return response({ evaluation, nextQuestion: secondQuestion, session: session({ answeredCount: 1, mode }) });
      }
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();
    renderAt('/interviews/interview-1');
    await browser.type(await screen.findByRole('textbox'), 'Typed fallback answer');
    await browser.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(await screen.findByRole('heading', { name: 'Score: 80/100' })).toBeInTheDocument();
  });

  it.each([
    ['VOICE', 'Start microphone recording', false],
    ['VIDEO', 'Start camera/microphone recording', false],
    ['VOICE', 'Start microphone recording', true],
    ['VIDEO', 'Start camera/microphone recording', true],
  ])(
    'handles %s recording with %s and a failed retry (replace transcript: %s)',
    async (mode, startButtonName, replaceTranscript) => {
      const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
      const capturedStream = {
        getAudioTracks: () => [tracks[0]],
        getTracks: () => tracks,
      };
      class TestMediaStream {
        constructor(nextTracks) {
          this.tracks = nextTracks;
        }

        getTracks() {
          return this.tracks;
        }
      }
      class TestMediaRecorder {
        constructor(recordingStream) {
          this.mimeType = 'audio/webm';
          this.state = 'inactive';
          this.stream = recordingStream;
        }

        start() {
          this.state = 'recording';
        }

        stop() {
          this.state = 'inactive';
          this.ondataavailable?.({
            data: new Blob(['recorded audio'], { type: this.mimeType }),
          });
          Promise.resolve().then(() => this.onstop?.());
        }
      }
      const navigatorMock = Object.create(globalThis.navigator);
      navigatorMock.mediaDevices = {
        getUserMedia: vi.fn(async (constraints) => {
          expect(constraints).toEqual(
            mode === 'VIDEO' ? { audio: true, video: true } : { audio: true },
          );
          return capturedStream;
        }),
      };
      vi.stubGlobal('navigator', navigatorMock);
      vi.stubGlobal('MediaRecorder', TestMediaRecorder);
      vi.stubGlobal('MediaStream', TestMediaStream);

      let transcriptionCount = 0;
      const fetchMock = vi.fn(async (input, options) => {
        const request = requestDetails(input, options);
        if (request.path === '/me') return response({ user: testUser });
        if (request.path === '/interviews/interview-1' && request.method === 'GET') {
          return response({
            currentQuestion: firstQuestion,
            error: null,
            lastEvaluation: null,
            session: session({ mode }),
          });
        }
        if (
          request.path === '/interviews/interview-1/transcriptions' &&
          request.method === 'POST'
        ) {
          expect(options.body).toBeInstanceOf(FormData);
          expect(options.body.get('audio')).toBeInstanceOf(Blob);
          transcriptionCount += 1;
          if (transcriptionCount === 2) return response({ message: 'Transcription failed.' }, 503);
          return response({ transcript: 'Use validation and a consistent error envelope.' });
        }
        if (
          request.path === '/interviews/interview-1/answers' &&
          request.method === 'POST'
        ) {
          const body = JSON.parse(options.body);
          expect(body).toMatchObject(replaceTranscript ? {
            answerText: 'Replacement typed answer', questionId: firstQuestion.id, source: 'TYPED',
          } : {
            answerText: 'Use validation and a consistent error envelope. Edited',
            durationMs: 1_500, questionId: firstQuestion.id, source: 'VOICE_TRANSCRIPT',
          });
          if (replaceTranscript) expect(body).not.toHaveProperty('durationMs');
          return response({
            evaluation: {
              ...evaluation,
              answerSource: 'VOICE_TRANSCRIPT',
              voiceMetrics: {
                durationMs: 1_500,
                fillerCount: 0,
                fillerRatePerMinute: 0,
                speakingPaceWpm: 240,
                wordCount: 6,
              },
            },
            nextQuestion: secondQuestion,
            session: session({ answeredCount: 1, mode }),
          });
        }
        throw new Error(`Unexpected request: ${request.method} ${request.path}`);
      });
      vi.stubGlobal('fetch', fetchMock);
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
      const browser = userEvent.setup();

      renderAt('/interviews/interview-1');
      await browser.click(await screen.findByRole('button', { name: startButtonName }));
      now.mockReturnValue(2_500);
      expect(screen.getByRole('button', { name: /submit/i })).toBeDisabled();
      await browser.click(screen.getByRole('button', { name: 'Stop and transcribe' }));
      expect(
        await screen.findByDisplayValue('Use validation and a consistent error envelope.'),
      ).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Submit answer' })).toBeEnabled();
      });
      await browser.click(screen.getByRole('button', { name: startButtonName }));
      now.mockReturnValue(10_000);
      await browser.click(screen.getByRole('button', { name: 'Stop and transcribe' }));
      await screen.findByText(/Transcription failed/);
      if (replaceTranscript) {
        await browser.clear(screen.getByRole('textbox'));
        await browser.type(screen.getByRole('textbox'), 'Replacement typed answer');
      } else {
        await browser.type(screen.getByRole('textbox'), ' Edited');
      }
      await browser.click(screen.getByRole('button', { name: 'Submit answer' }));
      expect(await screen.findByRole('heading', { name: 'Score: 80/100' })).toBeInTheDocument();
      expect(screen.getByText('Communication (voice)')).toBeInTheDocument();
      expect(tracks.every(({ stop }) => stop.mock.calls.length > 0)).toBe(true);
    },
  );

  it('recovers an errored AI operation through the retry action', async () => {
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/interviews/interview-1' && request.method === 'GET') {
        return response({
          currentQuestion: null,
          error: {
            code: 'AI_TIMEOUT',
            failedOperation: 'GENERATE_QUESTION',
            message: 'Question generation did not complete. Your existing interview data is safe.',
            retryable: true,
          },
          lastEvaluation: null,
          session: session({ status: 'ERROR' }),
        });
      }
      if (request.path === '/interviews/interview-1/retry') {
        return response({
          evaluation: null,
          nextQuestion: firstQuestion,
          session: session(),
        });
      }
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();

    renderAt('/interviews/interview-1');
    expect(await screen.findByText('This interview step needs to be retried.')).toBeInTheDocument();
    await browser.click(screen.getByRole('button', { name: 'Retry AI step' }));
    expect(await screen.findByText(firstQuestion.questionText)).toBeInTheDocument();
  });

  it('renders the final session score, dimensions, resume observation, and question result', async () => {
    const resumeEvaluation = {
      ...evaluation,
      resumeConsistency: {
        claim: {
          claimId: 'projects-1',
          section: 'projects',
          text: 'Built a student placement portal with Node.js.',
        },
        explanation: 'The answer explains the implementation choices in the confirmed claim.',
        status: 'SUPPORTED',
      },
    };
    const dimensionBreakdown = Object.fromEntries(
      Object.keys(evaluation.dimensionScores).map((id) => [
        id,
        { averageRaw: 4, normalizedScore: 80 },
      ]),
    );
    const report = {
      completedAt: '2026-08-21T12:00:00.000Z',
      endedEarlyAt: null,
      id: 'interview-1',
      items: [
        {
          answerText: 'I used validation middleware and a consistent error envelope.',
          conversationTurns: [
            { answerText: 'My original answer.', interviewerQuestion: null, voiceMetrics: { durationMs: 10000, speakingPaceWpm: 300, wordCount: 50, fillerCount: 2 }, videoMetrics: null },
            { answerText: 'A recorded example.', interviewerQuestion: 'Can you give an example?', voiceMetrics: { durationMs: 50000, speakingPaceWpm: 30, wordCount: 25, fillerCount: 3 }, videoMetrics: null },
          ],
          evaluation: resumeEvaluation,
          question: { ...firstQuestion, isResumeBased: true, questionType: 'RESUME_PROJECT' },
        },
        {
          answerText: 'A teamwork example.',
          evaluation: { kind: 'STAR', star: Object.fromEntries(['situation', 'task', 'action', 'result'].map((key) => [key, { status: 'NOT_FOUND', evidenceQuote: null, improvement: 'Add detail.' }])), overallAdvice: ['Use a specific teamwork example.'] },
          question: { ...secondQuestion, questionType: 'BEHAVIORAL', roundType: 'BEHAVIORAL' },
        },
        {
          answerSource: 'CONVERSATION',
          answerText: 'A saved but unevaluated answer.',
          conversationTurns: [{ answerText: 'A saved but unevaluated answer.', voiceMetrics: { durationMs: 1000, speakingPaceWpm: 600, wordCount: 10, fillerCount: 1 }, videoMetrics: null }],
          evaluation: null,
          question: { ...secondQuestion, id: 'question-3', position: 3 },
        },
      ],
      result: {
        areasToImprove: ['Include one concrete response example.'],
        completedQuestionCount: 10,
        dimensionBreakdown,
        isComplete: true,
        overallSessionScore: 80,
        strengths: ['Explains validation clearly.'],
      },
      role,
      roundPack: 'MIXED',
      scoringDimensions: [
        { id: 'technicalAccuracy', label: 'Technical / Content Accuracy' },
        { id: 'responseRelevance', label: 'Response Relevance' },
        { id: 'logicalStructure', label: 'Logical Structure' },
        { id: 'communicationClarity', label: 'Communication Clarity' },
        { id: 'professionalCertainty', label: 'Professional Certainty' },
      ],
      startedAt: '2026-08-21T11:00:00.000Z',
      status: 'COMPLETED',
      useResume: true,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input, options) => {
        const request = requestDetails(input, options);
        if (request.path === '/me') return response({ user: testUser });
        if (request.path === '/interviews/interview-1/report') {
          return response({ report });
        }
        throw new Error(`Unexpected request: ${request.method} ${request.path}`);
      }),
    );

    renderAt('/interviews/interview-1/results');
    expect(await screen.findByRole('heading', { name: 'Session result' })).toBeInTheDocument();
    expect(screen.getByText('Technical score / 100')).toBeInTheDocument();
    expect(screen.getByText(/Pace and filler rate use total recording time/)).toBeInTheDocument();
    expect(screen.getByText(/words such as “like” can be counted even when they are not fillers/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Voice practice signals' })).getByText('75')).toBeInTheDocument();
    expect(screen.getByText('Average recording: 30 sec')).toBeInTheDocument();
    expect(screen.getByText(/Pace range across recorded turns: 30–300 wpm/)).toBeInTheDocument();
    expect(screen.getByText('Not evaluated')).toBeInTheDocument();
    expect(screen.getByText('Technical / Content Accuracy')).toBeInTheDocument();
    expect(screen.getByText('Supported / explained')).toBeInTheDocument();
    expect(screen.getByText(/Built a student placement portal/)).toBeInTheDocument();
    expect(screen.getByText(/Question 1:/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByText(/Question 1:/));
    expect(screen.getByText(/Can you give an example/)).toBeInTheDocument();
    expect(screen.getByText(/A recorded example/)).toBeInTheDocument();
    expect(screen.getByText(/Voice: 50 sec recorded · 30 wpm · 25 transcript words/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByText(/Question 2:/));
    expect(screen.getByText('Use a specific teamwork example.')).toBeInTheDocument();
  });
});

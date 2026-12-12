import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthProvider } from '../auth/AuthProvider.jsx';
import { routeObjects } from './router.jsx';

const testUser = {
  consent: { acceptedAt: '2026-08-21T10:00:00.000Z', version: 'mvp-v1' },
  displayName: 'Analytics Student',
  email: 'analytics@example.com',
  id: 'user-1',
  selectedRoleId: 'backend-developer',
};

const response = (data, status = 200) => ({
  json: async () => (status >= 400 ? { error: data } : { data }),
  ok: status >= 200 && status < 300,
  status,
});

const requestDetails = (input, options = {}) => {
  const url = new URL(input);
  return {
    method: options.method ?? 'GET',
    path: url.pathname.replace('/api/v1', ''),
    roleId: url.searchParams.get('roleId'),
  };
};

const renderAt = (path) => {
  const router = createMemoryRouter(routeObjects, { initialEntries: [path] });
  render(
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>,
  );
};

const skill = (overrides = {}) => ({
  categoryId: 'server-fundamentals',
  categoryLabel: 'Server Fundamentals',
  coveredDifficulties: ['MEDIUM'],
  difficultyCoverage: { EASY: 0, HARD: 0, MEDIUM: 2 },
  evidenceConfidence: 'INSUFFICIENT',
  evidenceCount: 2,
  score: 72,
  sessionCount: 2,
  skillId: 'runtime-concurrency',
  skillLabel: 'Runtime Concurrency',
  topicStatus: 'ON_TRACK',
  trend: { delta: 4, direction: 'STABLE' },
  ...overrides,
});

const component = (score, weight) => ({
  available: true,
  effectiveWeight: weight,
  evidenceCount: 2,
  score,
  weight,
});

const dashboardData = (roleId = 'backend-developer') => {
  const backend = roleId === 'backend-developer';
  const role = backend
    ? { domain: 'Web Backend and API Development', id: roleId, label: 'Backend Developer' }
    : { domain: 'Web Frontend Development', id: roleId, label: 'Frontend Developer' };
  const skills = backend
    ? [
        skill(),
        skill({
          evidenceConfidence: 'DEVELOPING',
          evidenceCount: 3,
          score: 45,
          skillId: 'data-modeling',
          skillLabel: 'Data Modeling',
          topicStatus: 'WEAK_TOPIC',
        }),
        skill({
          coveredDifficulties: [],
          difficultyCoverage: { EASY: 0, HARD: 0, MEDIUM: 0 },
          evidenceCount: 0,
          score: 0,
          sessionCount: 0,
          skillId: 'authentication',
          skillLabel: 'Authentication',
          topicStatus: 'NEEDS_MORE_EVIDENCE',
        }),
      ]
    : [
        skill({
          categoryId: 'web-foundations',
          categoryLabel: 'Web Foundations',
          skillId: 'semantic-html',
          skillLabel: 'Semantic Html',
        }),
      ];
  return {
    competency: {
      calculationVersion: '1.0.0',
      categories: [],
      role,
      skills,
    },
    performanceTrend: [
      { completedAt: '2026-08-20T10:00:00.000Z', mode: 'TEXT', score: 62, sessionId: 'session-1' },
      { completedAt: '2026-08-21T10:00:00.000Z', mode: 'VOICE', score: 74, sessionId: 'session-2' },
    ],
    readiness: {
      components: {
        improvementTrend: component(70, 0.1667),
        recentPerformance: component(68, 0.5),
        resumeConsistency: {
          available: false,
          effectiveWeight: 0,
          evidenceCount: 0,
          score: null,
          weight: 0.1,
        },
        roleSkillCompetency: component(48, 0.3333),
      },
      disclaimer: 'This is a preparation indicator, not a probability of getting a job.',
      evidenceLevel: 'PRELIMINARY',
      evidenceLevelLabel: 'Preliminary / Low Evidence',
      explanation: 'The score combines stored role evidence.',
      missingEvidence: ['One required skill has no evaluated evidence yet.'],
      score: backend ? 61 : 54,
      targetRole: role,
    },
    recentInterviews: [
      {
        answeredCount: 10,
        completedAt: '2026-08-21T10:00:00.000Z',
        createdAt: '2026-08-21T09:00:00.000Z',
        id: 'session-2',
        questionCount: 10,
        role,
        score: 74,
        status: 'COMPLETED',
      },
    ],
    recommendations: [
      {
        reason: 'Competency 45/100 from 3 evidence items.',
        text: 'Practice Data Modeling in your next Backend Developer interview.',
        type: 'WEAK_TOPIC',
      },
    ],
    strongestSkills: skills.filter(({ score }) => score >= 60).slice(0, 1),
    targetRole: role,
    weakTopics: skills.filter(({ topicStatus }) => topicStatus === 'WEAK_TOPIC'),
  };
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Phase 4 dashboard and history', () => {
  it('identifies camera observations from an interview ended early', async () => {
    const data = dashboardData();
    data.videoTrend = [{ id: 'early-video', completedAt: '2026-08-21T10:00:00.000Z', status: 'ENDED_EARLY', mode: 'VIDEO', roundPack: 'BEHAVIORAL', summary: { answerCount: 1, sampleCount: 4, motionLevel: 0.2, faceSampleCount: 4, faceVisibleCount: 3, analysisDurationMs: 5000, durationAnswerCount: 1 } }];
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const req = requestDetails(input, options);
      if (req.path === '/me') return response({ user: testUser });
      if (req.path === '/dashboard') return response(data);
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    }));
    renderAt('/dashboard');
    const heading = await screen.findByRole('heading', { name: 'Camera practice history' });
    const section = heading.closest('section');
    expect(within(section).getByText(/ended early/)).toHaveTextContent('1 analyzed answer turns');
    expect(within(section).getByText(/face visible 75%/)).toBeInTheDocument();
  });
  it('explains when recent sessions have no voice or STAR observations', async () => {
    const data = { ...dashboardData(), practiceTrend: [] };
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const req = requestDetails(input, options);
      if (req.path === '/me') return response({ user: testUser });
      if (req.path === '/dashboard') return response(data);
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    }));
    renderAt('/dashboard');
    expect(await screen.findByText('No voice observations in those recent sessions.')).toBeInTheDocument();
    expect(screen.getByText('No STAR feedback in those recent sessions.')).toBeInTheDocument();
    expect(screen.getAllByText(/latest 30 completed or ended-early sessions/)).toHaveLength(2);
  });
  it('shows separate voice and STAR practice histories with explicit coverage', async () => {
    const data = dashboardData();
    data.practiceTrend = [{ id: 'practice-1', completedAt: '2026-08-21T10:00:00.000Z', status: 'ENDED_EARLY', mode: 'VOICE', roundPack: 'BEHAVIORAL', voice: { recordedTurns: 2, speakingPaceWpm: 100, wordCount: 80, fillerCount: null, paceRangeWpm: { min: 70, max: 120 } }, star: { answerCount: 1, dimensions: Object.fromEntries(['situation', 'task', 'action', 'result'].map((key) => [key, { PRESENT: 1, PARTIAL: 0, NOT_FOUND: 0, UNAVAILABLE: 0 }])) } }];
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const req = requestDetails(input, options);
      if (req.path === '/me') return response({ user: testUser });
      if (req.path === '/dashboard') return response(data);
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    }));
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { name: 'Voice practice history' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'STAR practice history' })).toBeInTheDocument();
    expect(screen.getByText(/filler count unavailable/)).toBeInTheDocument();
    expect(screen.getByText(/pace range 70–120 wpm/)).toBeInTheDocument();
    expect(screen.getByText(/situation: 1 identified/)).toBeInTheDocument();
    expect(screen.getByText(/not personality or a behavioral score/)).toBeInTheDocument();
  });
  it('renders readiness, competency, recommendations, charts, and readable chart alternatives', async () => {
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/dashboard') return response(dashboardData(request.roleId));
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderAt('/dashboard');

    expect(
      await screen.findByText('Interview Preparation Readiness Score'),
    ).toBeInTheDocument();
    expect(screen.getByText('61%')).toBeInTheDocument();
    expect(screen.getByText('Preliminary / Low Evidence')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Recent performance scores' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'All required skills' })).toBeInTheDocument();
    expect(screen.getAllByText('Runtime Concurrency').length).toBeGreaterThan(0);
    expect(screen.getByText('Data Modeling · 45/100')).toBeInTheDocument();
    expect(
      screen.getByText('Practice Data Modeling in your next Backend Developer interview.'),
    ).toBeInTheDocument();
    expect(document.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThanOrEqual(2);
  });

  it('filters the recent performance window by mode without changing readiness', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const req = requestDetails(input, options);
      if (req.path === '/me') return response({ user: testUser });
      if (req.path === '/dashboard') return response(dashboardData(req.roleId));
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    }));
    const browser = userEvent.setup();
    renderAt('/dashboard');
    await screen.findByText('61%');
    const list = screen.getByRole('list', { name: 'Recent performance scores' });
    expect(within(list).getByText('62/100')).toBeInTheDocument();
    expect(within(list).getByText('74/100')).toBeInTheDocument();
    await browser.selectOptions(screen.getByLabelText('Performance mode'), 'VOICE');
    expect(within(list).queryByText('62/100')).not.toBeInTheDocument();
    expect(within(list).getByText('74/100')).toBeInTheDocument();
    expect(screen.getByText('61%')).toBeInTheDocument();
    await browser.selectOptions(screen.getByLabelText('Performance mode'), 'VIDEO');
    expect(screen.getByText(/no completed technical sessions in the recent window match this mode/i)).toBeInTheDocument();
  });

  it('changes only the dashboard role view and explains that the saved target is unchanged', async () => {
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/dashboard') return response(dashboardData(request.roleId));
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();
    renderAt('/dashboard');

    await screen.findByText('61%');
    await browser.selectOptions(
      screen.getByLabelText('Viewing analytics for'),
      'frontend-developer',
    );
    expect(await screen.findByText('54%')).toBeInTheDocument();
    expect(
      screen.getByText(/saved interview target is unchanged/i),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('roleId=frontend-developer'),
      expect.anything(),
    );
  });

  it('shows completed and incomplete history actions and confirms recalculation on deletion', async () => {
    const completed = {
      answeredCount: 10,
      canOpenResult: true,
      completedAt: '2026-08-21T10:00:00.000Z',
      createdAt: '2026-08-21T09:00:00.000Z',
      id: 'completed-1',
      questionCount: 10,
      role: { id: 'backend-developer', label: 'Backend Developer' },
      score: 82,
      startedAt: '2026-08-21T09:30:00.000Z',
      status: 'COMPLETED',
    };
    const incomplete = {
      answeredCount: 3,
      canOpenResult: false,
      completedAt: null,
      createdAt: '2026-08-20T09:00:00.000Z',
      id: 'incomplete-1',
      questionCount: 10,
      role: { id: 'backend-developer', label: 'Backend Developer' },
      score: null,
      startedAt: '2026-08-20T09:30:00.000Z',
      status: 'AWAITING_ANSWER',
    };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    let deleted = false;
    const fetchMock = vi.fn(async (input, options) => {
      const request = requestDetails(input, options);
      if (request.path === '/me') return response({ user: testUser });
      if (request.path === '/interviews' && request.method === 'GET') {
        return response({
          items: deleted ? [incomplete] : [completed, incomplete],
          pagination: { page: 1, pageSize: 20, totalItems: deleted ? 1 : 2, totalPages: 1 },
        });
      }
      if (request.path === '/interviews/completed-1' && request.method === 'DELETE') {
        expect(JSON.parse(options.body)).toEqual({ confirmation: 'DELETE' });
        deleted = true;
        return response({
          deletedInterviewId: 'completed-1',
          recalculated: true,
          role: completed.role,
        });
      }
      throw new Error(`Unexpected request: ${request.method} ${request.path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const browser = userEvent.setup();

    renderAt('/history');
    expect(await screen.findByText('Session score 82/100')).toBeInTheDocument();
    expect(screen.getByText('3 of 10 answers evaluated')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View result' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Resume interview' })).toBeInTheDocument();
    await browser.click(screen.getAllByRole('button', { name: 'Delete' })[0]);

    expect(confirm).toHaveBeenCalledWith(
      expect.stringMatching(/recalculate Backend Developer competency and readiness/),
    );
    expect(
      await screen.findByText(
        'Interview deleted. Backend Developer competency and readiness were recalculated.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Session score 82/100')).not.toBeInTheDocument();
    });
  });

  it('returns to the previous history page after deleting the last interview on the final page', async () => {
    const item = (id) => ({ id, answeredCount: 10, canOpenResult: true, completedAt: '2026-08-21T10:00:00.000Z', questionCount: 10, role: { id: 'backend-developer', label: 'Backend Developer' }, score: id === 'last' ? 82 : 76, status: 'COMPLETED' });
    let deleted = false;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const { path, method } = requestDetails(input, options);
      const page = Number(new URL(input).searchParams.get('page'));
      if (path === '/me') return response({ user: testUser });
      if (path === '/interviews' && method === 'GET') return response({ items: page === 2 ? [item('last')] : [item('first')], pagination: { page, pageSize: 20, totalItems: deleted ? 20 : 21, totalPages: deleted ? 1 : 2 } });
      if (path === '/interviews/last' && method === 'DELETE') { deleted = true; return response({ recalculated: false }); }
      throw new Error(`Unexpected request: ${method} ${path}`);
    }));
    const browser = userEvent.setup();
    renderAt('/history');
    await browser.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Session score 82/100')).toBeInTheDocument();
    await browser.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Session score 76/100')).toBeInTheDocument();
    expect(screen.queryByText('No interviews yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Interview history pages' })).not.toBeInTheDocument();
  });

  it('reloads the current page after deletion so previously hidden interviews fill it', async () => {
    const item = (id, score) => ({ id, answeredCount: 10, canOpenResult: true, completedAt: '2026-08-21T10:00:00.000Z', questionCount: 10, role: { id: 'backend-developer', label: 'Backend Developer' }, score, status: 'COMPLETED' });
    let deleted = false;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const { path, method } = requestDetails(input, options);
      if (path === '/me') return response({ user: testUser });
      if (path === '/interviews' && method === 'GET') return response({ items: deleted ? [item('previously-hidden', 93)] : [item('first', 82)], pagination: { page: 1, pageSize: 20, totalItems: deleted ? 20 : 21, totalPages: deleted ? 1 : 2 } });
      if (path === '/interviews/first' && method === 'DELETE') { deleted = true; return response({ recalculated: false }); }
      throw new Error(`Unexpected request: ${method} ${path}`);
    }));
    const browser = userEvent.setup();
    renderAt('/history');
    expect(await screen.findByText('Session score 82/100')).toBeInTheDocument();
    await browser.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Session score 93/100')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Interview history pages' })).not.toBeInTheDocument();
  });

  it('hides stale history and offers a retry when refresh fails after deletion', async () => {
    const item = { id: 'deleted', answeredCount: 10, canOpenResult: true, completedAt: '2026-08-21T10:00:00.000Z', questionCount: 10, role: { id: 'backend-developer', label: 'Backend Developer' }, score: 82, status: 'COMPLETED' };
    let historyRequests = 0;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn(async (input, options) => {
      const { path, method } = requestDetails(input, options);
      if (path === '/me') return response({ user: testUser });
      if (path === '/interviews' && method === 'GET') {
        historyRequests += 1;
        if (historyRequests === 2) return response({ message: 'History temporarily unavailable.' }, 503);
        return response({ items: historyRequests === 1 ? [item] : [], pagination: { page: 1, pageSize: 20, totalItems: historyRequests === 1 ? 1 : 0, totalPages: 1 } });
      }
      if (path === '/interviews/deleted' && method === 'DELETE') return response({ recalculated: false });
      throw new Error(`Unexpected request: ${method} ${path}`);
    }));
    const browser = userEvent.setup();
    renderAt('/history');
    expect(await screen.findByText('Session score 82/100')).toBeInTheDocument();
    await browser.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('History temporarily unavailable.')).toBeInTheDocument();
    expect(screen.getByText('Interview deleted.')).toBeInTheDocument();
    expect(screen.queryByText('Session score 82/100')).not.toBeInTheDocument();
    await browser.click(screen.getByRole('button', { name: 'Retry loading history' }));
    expect(await screen.findByText('No interviews yet')).toBeInTheDocument();
    expect(screen.queryByText('History temporarily unavailable.')).not.toBeInTheDocument();
  });
});

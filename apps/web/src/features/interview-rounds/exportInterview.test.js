import { afterEach, expect, it, vi } from 'vitest';
import { downloadInterviewReport, formatReadableInterview } from './exportInterview.js';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('downloads only the supplied report and releases the object URL', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const create = vi.fn().mockReturnValue('blob:test');
  const revoke = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: revoke }));
  let filename;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function capture() { filename = this.download; });
  const report = { id: '../example', items: [{ answerText: 'My answer', conversationTurns: [{ answerText: 'Follow-up' }] }] };
  downloadInterviewReport(report);
  expect(filename).toBe('interview-example.json');
  expect(create).toHaveBeenCalledOnce();
  const blob = create.mock.calls[0][0];
  expect(blob.type).toBe('application/json;charset=utf-8');
  const contents = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsText(blob);
  });
  const decoded = JSON.parse(contents);
  expect(decoded).toMatchObject({ format: 'ai-interview-report', version: 1, report });
  expect(decoded.interpretation.camera).toMatch(/Missed face detections can omit head turns/);
  expect(decoded.interpretation.voice).toMatch(/not personality or hiring assessments/);
  expect(decoded.interpretation.voice).toMatch(/common words such as like can be counted even when they are not fillers/);
  expect(new Date(decoded.exportedAt).getTime()).not.toBeNaN();
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(revoke).toHaveBeenCalledWith('blob:test');
  expect(document.querySelector('a[download]')).toBeNull();
});

it('keeps conversational and STAR feedback readable without inventing a score', () => {
  const result = formatReadableInterview({
    role: { label: 'Developer' }, language: 'hi', status: 'COMPLETED', roundPack: 'BEHAVIORAL', result: { completedQuestionCount: 1, overallSessionScore: null },
    items: [{ question: { position: 1, questionText: 'समस्या कैसे सुलझाई?' }, conversationTurns: [{ answerText: 'मैंने जाँच की।' }, { interviewerQuestion: 'फिर क्या हुआ?', answerText: 'हमने सुधार किया।' }], evaluation: { kind: 'STAR', star: { action: { status: 'PRESENT', evidenceQuote: 'मैंने जाँच की।', improvement: 'और विवरण दें।' } }, overallAdvice: ['परिणाम बताएं।'] } }],
  });
  expect(result).toContain('समस्या कैसे सुलझाई?');
  expect(result).toContain('Follow-up: फिर क्या हुआ?');
  expect(result).toContain('Evidence: मैंने जाँच की।');
  expect(result).toContain('Technical score: Not available');
  expect(result).not.toContain('Score: 0/100');
  expect(result).toContain('Neither download can restore an interview');
});

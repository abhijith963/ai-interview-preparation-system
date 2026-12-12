// This is a portable copy of the already-authorized report, not a database backup.
const download = (report, contents, extension, mimeType) => {
  const blob = new Blob([contents], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    const safeId = String(report.id ?? 'report').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'report';
    anchor.href = url;
    anchor.download = `interview-${safeId}.${extension}`;
    document.body.append(anchor);
    try { anchor.click(); } finally { anchor.remove(); }
  } finally {
    // Some browsers need the URL to remain valid briefly after the click.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};

export function downloadInterviewReport(report) {
  const payload = {
    format: 'ai-interview-report',
    version: 1,
    exportedAt: new Date().toISOString(),
    interpretation: {
      camera: 'Camera observations are experimental estimates, not eye contact, attention, personality or hiring suitability. Missed face detections can omit head turns; a low estimate does not prove the person faced the camera.',
      voice: 'Voice observations are practice estimates and may be affected by recording conditions and transcript edits; common words such as like can be counted even when they are not fillers. They are not personality or hiring assessments.',
    },
    report,
  };
  download(report, `${JSON.stringify(payload, null, 2)}\n`, 'json', 'application/json');
}

export function formatReadableInterview(report) {
  const lines = [
    'INTERVIEW PRACTICE REPORT',
    `Role: ${report.role?.label ?? 'Unknown'}`,
    `Mode: ${report.mode ?? 'TEXT'} | Language: ${report.language ?? 'en'} | Status: ${report.status ?? 'Unknown'}`,
    `Evaluated answers: ${report.result?.completedQuestionCount ?? 0} | ${report.roundPack && report.roundPack !== 'TECHNICAL' ? 'Technical score' : 'Session score'}: ${report.result?.overallSessionScore ?? 'Not available'}`,
    'Practice feedback is not a hiring prediction. Camera and voice observations are estimates.',
    '',
  ];
  for (const item of report.items ?? []) {
    lines.push(`Question ${item.question?.position ?? ''}: ${item.question?.questionText ?? 'Not available'}`);
    if (item.conversationTurns?.length) {
      for (const [index, turn] of item.conversationTurns.entries()) {
        if (turn.interviewerQuestion) lines.push(`Follow-up: ${turn.interviewerQuestion}`);
        lines.push(`Answer ${index + 1}: ${turn.answerText ?? 'Not answered'}`);
      }
    } else lines.push(`Answer: ${item.answerText ?? 'Not answered'}`);
    const evaluation = item.evaluation;
    if (evaluation?.kind === 'STAR') {
      if (evaluation.questionRelevance) lines.push(`Relevance: ${evaluation.questionRelevance.status} — ${evaluation.questionRelevance.explanation}`);
      for (const key of ['situation', 'task', 'action', 'result']) {
        const part = evaluation.star?.[key];
        if (!part) continue;
        lines.push(`${key.toUpperCase()}: ${part.status}`);
        if (part.evidenceQuote) lines.push(`  Evidence: ${part.evidenceQuote}`);
        if (part.improvement) lines.push(`  Try next: ${part.improvement}`);
      }
      for (const advice of evaluation.overallAdvice ?? []) lines.push(`Next step: ${advice}`);
    } else if (evaluation) {
      lines.push(`Score: ${evaluation.answerScore ?? 'Not available'}/100`);
      for (const strength of evaluation.strengths ?? []) lines.push(`Strength: ${strength}`);
      for (const advice of [...(evaluation.missingOrIncorrectPoints ?? []), ...(evaluation.improvementAdvice ?? [])]) lines.push(`Improve: ${advice}`);
    } else lines.push('Not evaluated.');
    lines.push('');
  }
  lines.push('This readable report omits detailed voice/camera observations. Download interview data (JSON) for the full available report. Neither download can restore an interview into the app.');
  return `${lines.join('\n')}\n`;
}

export function downloadReadableInterview(report) {
  download(report, formatReadableInterview(report), 'txt', 'text/plain');
}

const dimensions = [
  ['situation', 'Situation'],
  ['task', 'Task'],
  ['action', 'Action'],
  ['result', 'Result'],
];
const labels = { PRESENT: 'Identified', PARTIAL: 'Some detail', NOT_FOUND: 'Not identified' };
const relevanceLabels = { ADDRESSES: 'Addresses the question', PARTLY_ADDRESSES: 'Partly addresses the question', NOT_CLEAR: 'Connection is not clear' };

export function StarFeedback({ evaluation, language = 'en' }) {
  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-slate-600">STAR feedback reviews the example in your answer, not your personality or suitability for a job.</p>
      {evaluation.questionRelevance ? <p className="text-sm text-slate-700"><strong>{relevanceLabels[evaluation.questionRelevance.status]}:</strong> <span lang={language}>{evaluation.questionRelevance.explanation}</span></p> : null}
      <dl className="grid gap-3 sm:grid-cols-2">
        {dimensions.map(([key, label]) => {
          const item = evaluation.star[key];
          return (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4" key={key}>
              <dt className="font-semibold text-slate-950">{label} <span className="font-normal text-slate-600">· {labels[item.status]}</span></dt>
              <dd className="mt-2 text-sm leading-6 text-slate-600">
                {item.evidenceQuote ? <p><strong>From your answer:</strong> <span lang={language}>“{item.evidenceQuote}”</span></p> : <p>No supporting detail was identified.</p>}
                <p className="mt-2"><strong>Try next:</strong> <span lang={language}>{item.improvement}</span></p>
              </dd>
            </div>
          );
        })}
      </dl>
      <div><h3 className="font-semibold text-slate-950">Next steps</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">{evaluation.overallAdvice.map((advice, index) => <li key={index} lang={language}>{advice}</li>)}</ul></div>
    </div>
  );
}

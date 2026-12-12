export function TranscriptionReview({ review, disabled }) {
  return (
    <div className="space-y-1">
      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input checked={review.enabled} disabled={disabled} onChange={(event) => review.toggle(event.target.checked)} type="checkbox" />
        <span>Optional experimental transcript-review diagnostic. Select before recording. The transcription model may flag segments with low decoding likelihood; this cannot confirm accuracy or judge your speaking. Language, accent and audio conditions can affect the signal. The diagnostic is shown for this take and is not saved.</span>
      </label>
      {review.result ? <p className="text-sm text-slate-600" role="status">{review.result === 'unavailable' ? 'The provider did not return usable review metadata. You can still review and submit your transcript.' : `${review.result.lowLikelihoodSegments} of ${review.result.segmentCount} segments crossed the experimental low-likelihood threshold (average log probability below -1.0). This is not an accuracy score; review the full transcript, including segments not flagged.`}</p> : null}
    </div>
  );
}

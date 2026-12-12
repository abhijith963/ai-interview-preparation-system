export function QuietGapConsent({ analysis, disabled }) {
  return (
    <div className="space-y-1">
      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input checked={analysis.enabled} disabled={disabled} onChange={(event) => analysis.toggle(event.target.checked)} type="checkbox" />
        <span>Optional experimental low-energy gap estimate for this answer. Select before recording. Audio is analyzed on your device and the summary is saved with your answer. Noise and microphone settings affect the estimate; it does not measure confidence or personality.</span>
      </label>
      {analysis.status ? <p className="text-sm text-slate-600" role="status">{analysis.status}</p> : null}
    </div>
  );
}

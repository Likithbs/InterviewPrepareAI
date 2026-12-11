import ReactMarkdown from 'react-markdown';

const SUMMARY_TITLES = {
    coding: 'Coding Interview Complete',
    resume: 'Resume Interview Complete',
    hr: 'HR Interview Complete',
};

function getSignalClass(signal) {
    const normalized = (signal || '').toLowerCase();
    if (normalized === 'no hire') return 'signal-no-hire';
    if (normalized === 'lean hire') return 'signal-lean-hire';
    return 'signal-hire';
}

function getScoreBarClass(score) {
    if (score >= 8) return 'score-high';
    if (score >= 6) return 'score-mid';
    return 'score-low';
}

export default function SummaryPage({
    summary,
    scorecard,
    sessionId,
    interviewType = 'coding',
    sessionTitle,
    onNewSession,
    onViewTranscript,
    onDashboard,
    onRestart,
}) {
    const summaryTitle = SUMMARY_TITLES[interviewType] || SUMMARY_TITLES.coding;
    const headline = sessionTitle || summaryTitle.replace(' Complete', '');
    const handleNewSession = onNewSession || onRestart;
    const handleDashboard = onDashboard || onRestart;

    return (
        <div className="summary-page">
            <div className="summary-topbar">
                <h3>{summaryTitle}</h3>
                <span className="summary-status">
                    SESSION ENDED
                </span>
            </div>

            <div className="summary-main">
                <div className="summary-container">
                    <div className="summary-header">
                        <h1>
                            {headline} <span className="accent">Complete</span>
                        </h1>
                        <p>
                            &gt; Performance analysis generated. Review your structured scorecard and detailed feedback below.
                        </p>
                    </div>

                    {scorecard && (
                        <div className="scorecard-panel">
                            <div className="scorecard-hero">
                                <div className="scorecard-overall">
                                    <span className="scorecard-overall-label">OVERALL SCORE</span>
                                    <div className="scorecard-overall-value">
                                        {scorecard.overall_score}
                                        <span>/10</span>
                                    </div>
                                </div>
                                <div className="scorecard-signal-wrap">
                                    <span className="scorecard-overall-label">HIRING SIGNAL</span>
                                    <span className={`hire-signal-badge ${getSignalClass(scorecard.hire_signal)}`}>
                                        {scorecard.hire_signal}
                                    </span>
                                </div>
                            </div>

                            {scorecard.dimensions?.length > 0 && (
                                <div className="scorecard-dimensions">
                                    {scorecard.dimensions.map((dim) => (
                                        <div key={dim.name} className="scorecard-dim-card">
                                            <div className="scorecard-dim-header">
                                                <span className="scorecard-dim-name">{dim.name}</span>
                                                <span className="scorecard-dim-score">{dim.score}/10</span>
                                            </div>
                                            <div className="scorecard-bar-track">
                                                <div
                                                    className={`scorecard-bar-fill ${getScoreBarClass(dim.score)}`}
                                                    style={{ width: `${Math.min(100, Math.max(0, dim.score * 10))}%` }}
                                                />
                                            </div>
                                            {dim.note && <p className="scorecard-dim-note">{dim.note}</p>}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {(scorecard.strengths?.length > 0 || scorecard.improvements?.length > 0) && (
                                <div className="scorecard-highlights">
                                    {scorecard.strengths?.length > 0 && (
                                        <div className="scorecard-highlight-col">
                                            <h4>Strengths</h4>
                                            <ul>
                                                {scorecard.strengths.map((item, idx) => (
                                                    <li key={idx}>+ {item}</li>
                                                ))}
                                            </ul>
                                        </div>
                                    )}
                                    {scorecard.improvements?.length > 0 && (
                                        <div className="scorecard-highlight-col">
                                            <h4>Focus Areas</h4>
                                            <ul>
                                                {scorecard.improvements.map((item, idx) => (
                                                    <li key={idx}>- {item}</li>
                                                ))}
                                            </ul>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="summary-content">
                        <ReactMarkdown>{summary || 'No summary available.'}</ReactMarkdown>
                    </div>

                    <div className="summary-actions">
                        <button className="btn btn-primary btn-lg" onClick={handleNewSession}>
                            New Session -&gt;
                        </button>
                        {onViewTranscript && sessionId && (
                            <button className="btn btn-lg" onClick={onViewTranscript}>
                                View Transcript
                            </button>
                        )}
                        <button className="btn btn-lg" onClick={handleDashboard}>
                            Back to Dashboard
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

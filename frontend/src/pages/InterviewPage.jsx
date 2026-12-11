import { useCallback, useEffect, useRef, useState } from 'react';

import Editor from '@monaco-editor/react';
import ReactMarkdown from 'react-markdown';

import { runCode, runAllCode } from '../api';
import { useAuthContext } from '../contexts/AuthContext';

const LANG_MAP = {
    python3: 'python',
    javascript: 'javascript',
    java: 'java',
    cpp: 'cpp',
    typescript: 'typescript',
    go: 'go',
    c: 'c',
};

const INTERVIEW_COPY = {
    coding: {
        label: 'Coding DSA',
        summary: 'Solve the selected problem out loud while the interviewer probes tradeoffs, bugs, edge cases, and complexity.',
        prompt: 'Explain your approach, code iteratively, and respond to interviewer follow-ups as if this were a real live round.',
        notePlaceholder: '',
    },
    resume: {
        label: 'Resume Deep Dive',
        summary: 'Expect deep questions on projects, ownership, decisions, impact, and theory topics that appear in your resume.',
        prompt: 'Answer like a real interview: use specifics, metrics, tradeoffs, and concrete stories behind what you built.',
        notePlaceholder: 'Jot down project metrics, architecture details, tradeoffs, and theory topics you want to mention...',
    },
    hr: {
        label: 'HR Interview',
        summary: 'Expect realistic behavioral questions on teamwork, ownership, conflict, motivation, growth, and role fit.',
        prompt: 'Use structured stories, stay specific, and keep your answers grounded in real experiences from your resume.',
        notePlaceholder: 'Draft STAR stories, leadership examples, conflict resolution points, and reasons for role fit...',
    },
};

function Waveform({ active }) {
    return (
        <span className="waveform">
            {[0, 1, 2, 3, 4].map((index) => (
                <span key={index} className={`waveform-bar ${active ? '' : 'idle'}`} />
            ))}
        </span>
    );
}

function AsciiProgress({ percent, width = 20, timerClass }) {
    const filled = Math.round((percent / 100) * width);
    const empty = width - filled;

    return (
        <span className={`timer-ascii ${timerClass}`}>
            [<span className="filled">{'#'.repeat(filled)}</span>{'-'.repeat(empty)}]
        </span>
    );
}

function SessionBrief({ interviewType, problem, duration, resumeFileName, targetRole, interviewerMood }) {
    const content = INTERVIEW_COPY[interviewType] || INTERVIEW_COPY.coding;

    return (
        <div className="brief-stack">
            <div className="brief-card">
                <span className="brief-label">Mode</span>
                <strong>{content.label}</strong>
                <p>{content.summary}</p>
            </div>

            <div className="brief-card">
                <span className="brief-label">Interview Plan</span>
                <p>{content.prompt}</p>
                <div className="brief-tags">
                    <span className="problem-tag">{duration} min</span>
                    <span className="problem-tag">{interviewerMood}</span>
                    {targetRole && <span className="problem-tag">{targetRole}</span>}
                </div>
            </div>

            {interviewType === 'coding' && (
                <div className="brief-card">
                    <span className="brief-label">Problem</span>
                    <div className="problem-content">
                        <div dangerouslySetInnerHTML={{ __html: problem?.description || '' }} />
                    </div>
                </div>
            )}

            {interviewType !== 'coding' && (
                <div className="brief-card">
                    <span className="brief-label">Resume Source</span>
                    <p>{resumeFileName || 'Uploaded resume'}</p>
                    <ul className="brief-list">
                        <li>Projects, impact, and ownership can be challenged deeply.</li>
                        <li>Theory and topic questions can come from technologies mentioned in the resume.</li>
                        <li>Expect follow-ups that test specificity, authenticity, and reflection.</li>
                    </ul>
                </div>
            )}
        </div>
    );
}

export default function InterviewPage({
    interviewType = 'coding',
    problem,
    language,
    languageId,
    duration,
    numQuestions = 1,
    interviewerMood,
    sessionTitle,
    sessionLabel,
    resumeFileName,
    targetRole,
    interview,
    onEnd,
}) {
    const {
        messages,
        isLoading,
        isSpeaking,
        liveError,
        isLiveConnecting,
        isLiveConnected,
        isMicActive,
        liveEnabled,
        liveSupported,
        ensureLiveConnection,
        disconnectLive,
        toggleMicrophone,
        setLivePlaybackEnabled,
        sendMessage,
        end,
        setCode,
        speakMessage,
    } = interview;

    const isCodingInterview = interviewType === 'coding';
    const sessionCopy = INTERVIEW_COPY[interviewType] || INTERVIEW_COPY.coding;
    const initialCode = problem?.code_stubs?.[language] || '// Start coding here\n';

    const [inputText, setInputText] = useState('');
    const [code, setCodeState] = useState(initialCode);
    const [notes, setNotes] = useState('');
    const [output, setOutput] = useState(null);
    const [isRunning, setIsRunning] = useState(false);
    const [isRunningAll, setIsRunningAll] = useState(false);
    const [batchResults, setBatchResults] = useState(null);
    const [activeBatchCaseIdx, setActiveBatchCaseIdx] = useState(0);
    const [showTestCases, setShowTestCases] = useState(false);
    const [selectedExampleIdx, setSelectedExampleIdx] = useState(0);
    const [customStdin, setCustomStdin] = useState(problem?.examples?.[0]?.input ?? '');
    const [customExpected, setCustomExpected] = useState(problem?.examples?.[0]?.output ?? '');
    const [timeLeft, setTimeLeft] = useState(duration * 60);
    const [autoVoice, setAutoVoice] = useState(true);
    const [editorExpanded, setEditorExpanded] = useState(false);
    const [silenceWarning, setSilenceWarning] = useState(false);
    const chatEndRef = useRef(null);
    const lastAiMsgRef = useRef(0);
    const hasEndedRef = useRef(false);
    const lastUserActivityRef = useRef(Date.now());
    const silenceNudgeSentRef = useRef(false);
    const { getToken } = useAuthContext();

    useEffect(() => {
        if (!liveEnabled) {
            return undefined;
        }
        void ensureLiveConnection();
        return () => {
            void disconnectLive();
        };
    }, [disconnectLive, ensureLiveConnection, liveEnabled]);

    useEffect(() => {
        if (isCodingInterview) {
            setCode(code);
        }
    }, [code, isCodingInterview, setCode]);

    const handleEndInterview = useCallback(async () => {
        if (hasEndedRef.current) return;
        hasEndedRef.current = true;
        const summary = await end();
        onEnd(summary);
    }, [end, onEnd]);

    useEffect(() => {
        const timer = setInterval(() => {
            setTimeLeft((previous) => {
                if (previous <= 1) {
                    clearInterval(timer);
                    handleEndInterview();
                    return 0;
                }
                return previous - 1;
            });
        }, 1000);

        return () => clearInterval(timer);
    }, [handleEndInterview]);

    // Silence detection: warn at 60s, auto-nudge at 90s
    useEffect(() => {
        const silenceTimer = setInterval(() => {
            const elapsed = (Date.now() - lastUserActivityRef.current) / 1000;

            if (elapsed >= 60 && !silenceWarning) {
                setSilenceWarning(true);
            } else if (elapsed < 60 && silenceWarning) {
                setSilenceWarning(false);
            }

            // Auto-nudge at 90s if not already loading and not already nudged
            if (elapsed >= 90 && !silenceNudgeSentRef.current && !isLoading && !hasEndedRef.current) {
                silenceNudgeSentRef.current = true;
                sendMessage(
                    '[SYSTEM: The candidate has been silent for over 90 seconds. As a real interviewer would, gently check in — ask if they need a moment, offer a small hint, or encourage them to think aloud.]'
                );
            }
        }, 5000);

        return () => clearInterval(silenceTimer);
    }, [isLoading, sendMessage, silenceWarning]);

    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    useEffect(() => {
        setLivePlaybackEnabled(autoVoice);
    }, [autoVoice, setLivePlaybackEnabled]);

    useEffect(() => {
        if (!autoVoice) return;
        if (isLiveConnected) return;
        const aiMessages = messages.filter((message) => message.role === 'ai');
        if (aiMessages.length > lastAiMsgRef.current) {
            const latestAiMessage = aiMessages[aiMessages.length - 1];
            speakMessage(latestAiMessage.text);
            lastAiMsgRef.current = aiMessages.length;
        }
    }, [isLiveConnected, messages, autoVoice, speakMessage]);

    const handleCodeChange = (value) => {
        const nextCode = value || '';
        setCodeState(nextCode);
        setCode(nextCode);
        lastUserActivityRef.current = Date.now();
        silenceNudgeSentRef.current = false;
        setSilenceWarning(false);
    };

    const handleSend = () => {
        if (!inputText.trim()) return;
        sendMessage(inputText.trim());
        setInputText('');
        lastUserActivityRef.current = Date.now();
        silenceNudgeSentRef.current = false;
        setSilenceWarning(false);
    };

    const handleSelectExample = (idx) => {
        setSelectedExampleIdx(idx);
        const ex = problem?.examples?.[idx];
        if (ex) {
            setCustomStdin(ex.input ?? '');
            setCustomExpected(ex.output ?? '');
        }
    };

    const handleRunCode = async () => {
        if (!isCodingInterview) return;

        setIsRunning(true);
        setBatchResults(null);
        setOutput({ type: 'info', text: '> Compiling & running...' });

        try {
            const token = await getToken();
            const response = await runCode(code, languageId, customStdin, customExpected, token, interview.sessionId);
            if (response.success) {
                const result = response.result;
                const statusId = result.status_id;
                const isAccepted = result.status === 'Accepted' || statusId === 3;
                const isWrongAnswer = result.status === 'Wrong Answer' || statusId === 4;
                const errorParts = [result.compile_output, result.stderr, result.message].filter(Boolean);
                const hasError = errorParts.length > 0 || (typeof statusId === 'number' && statusId >= 5);

                if (hasError) {
                    const combinedError = [
                        ...errorParts,
                        result.stdout ? `Stdout:\n${result.stdout}` : '',
                    ].filter(Boolean).join('\n\n') || result.status || 'Runtime/Compilation error';

                    setOutput({
                        type: 'error',
                        text: combinedError,
                        status: result.status,
                        label: (result.status || 'ERROR').toUpperCase(),
                        time: result.time,
                        memory: result.memory,
                    });
                } else if (isWrongAnswer) {
                    setOutput({
                        type: 'error',
                        text: result.stdout || '(no output)',
                        status: result.status,
                        label: 'WRONG ANSWER',
                        expected: customExpected,
                        time: result.time,
                        memory: result.memory,
                    });
                } else if (isAccepted) {
                    setOutput({
                        type: 'success',
                        text: result.stdout || '(no output)',
                        time: result.time,
                        memory: result.memory,
                        status: result.status,
                        label: customExpected.trim() ? 'ACCEPTED' : 'EXECUTED',
                    });
                } else {
                    setOutput({
                        type: result.stdout ? 'success' : 'info',
                        text: result.stdout || result.status || 'No output',
                        time: result.time,
                        memory: result.memory,
                        status: result.status,
                    });
                }
            }
        } catch (err) {
            setOutput({
                type: 'error',
                label: 'EXECUTION ERROR',
                text: err?.message || 'Execution failed.',
            });
        } finally {
            setIsRunning(false);
        }
    };

    const handleRunAllExamples = async () => {
        if (!isCodingInterview || !problem?.examples?.length) return;

        setIsRunningAll(true);
        setOutput(null);
        setBatchResults({ loading: true });
        setActiveBatchCaseIdx(0);

        try {
            const token = await getToken();
            const response = await runAllCode(
                code,
                languageId,
                problem.examples,
                token,
                interview.sessionId
            );
            if (response.success) {
                setBatchResults({
                    loading: false,
                    passedCount: response.passed_count,
                    totalCount: response.total_count,
                    allPassed: response.all_passed,
                    results: response.results || [],
                });
                const firstFailed = (response.results || []).findIndex((r) => !r.passed);
                setActiveBatchCaseIdx(firstFailed >= 0 ? firstFailed : 0);
            }
        } catch (err) {
            setBatchResults(null);
            setOutput({
                type: 'error',
                label: 'BATCH RUN ERROR',
                text: err?.message || 'Failed to run all examples.',
            });
        } finally {
            setIsRunningAll(false);
        }
    };

    const formatTime = (seconds) => {
        const minutes = Math.floor(seconds / 60);
        const remainingSeconds = seconds % 60;
        return `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
    };

    const formatTimestamp = (timestamp) => {
        const date = new Date(timestamp);
        return date.toLocaleTimeString('en-US', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });
    };

    const totalSeconds = Math.max(duration * 60, 1);
    const progress = ((totalSeconds - timeLeft) / totalSeconds) * 100;
    const timerClass = timeLeft < 60 ? 'danger' : timeLeft < 300 ? 'warning' : '';
    const title = sessionTitle || problem?.title || sessionLabel || 'Interview';
    const liveStatusLabel = isLiveConnected
        ? 'Gemini Live'
        : liveEnabled
            ? (isLiveConnecting ? 'Connecting Live' : 'Live Fallback')
            : 'Standard Voice';
    const questionsLabel = `${numQuestions} Q`;

    return (
        <div className="interview-page">
            <div className="interview-topbar">
                <div className="interview-topbar-left">
                    <h2>{title}</h2>
                    <span className="topbar-separator" />
                    <span className="session-pill">{sessionCopy.label}</span>
                    <span className="topbar-separator" />
                    <span className="session-pill">{questionsLabel}</span>
                    {silenceWarning && (
                        <>
                            <span className="topbar-separator" />
                            <span className="silence-warning-pill">⏸ Silent</span>
                        </>
                    )}
                    {isCodingInterview && problem?.difficulty && (
                        <>
                            <span className="topbar-separator" />
                            <span className={`badge badge-${problem.difficulty.toLowerCase()}`}>
                                {problem.difficulty}
                            </span>
                        </>
                    )}
                    {isCodingInterview && (
                        <>
                            <span className="topbar-separator" />
                            <span className="topbar-meta">{LANG_MAP[language] || language}</span>
                        </>
                    )}
                    {!isCodingInterview && targetRole && (
                        <>
                            <span className="topbar-separator" />
                            <span className="topbar-meta">{targetRole}</span>
                        </>
                    )}
                </div>

                <div className="interview-topbar-center">
                    <AsciiProgress percent={progress} timerClass={timerClass} />
                    <div className={`timer ${timerClass}`}>
                        {formatTime(timeLeft)}
                    </div>
                </div>

                <div className="interview-topbar-right">
                    <div className="live-connection-pill">
                        <span className={`status-dot ${isLiveConnected ? '' : 'offline'}`} />
                        <span>{liveStatusLabel}</span>
                    </div>
                    {isSpeaking && <Waveform active={true} />}
                    {liveEnabled && liveSupported && (
                        <button
                            className={`btn btn-sm ${isMicActive ? 'btn-primary' : ''}`}
                            onClick={() => void toggleMicrophone()}
                            title={isMicActive ? 'Mute microphone' : 'Unmute microphone'}
                        >
                            {isMicActive ? 'Mic On' : 'Mic Off'}
                        </button>
                    )}
                    <button
                        className={`btn btn-sm ${autoVoice ? 'btn-primary' : ''}`}
                        onClick={() => setAutoVoice(!autoVoice)}
                        title={autoVoice ? 'Voice on' : 'Voice off'}
                    >
                        {autoVoice ? 'Voice On' : 'Voice Off'}
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={handleEndInterview}>
                        End
                    </button>
                </div>
            </div>

            <div className="timer-progress">
                <div
                    className={`timer-progress-bar ${timerClass}`}
                    style={{ width: `${progress}%` }}
                />
            </div>

            <div className={`interview-content ${editorExpanded ? 'editor-expanded' : ''}`}>
                <div className="interview-panel panel-problem">
                    <div className="panel-header">
                        <h3>{isCodingInterview ? 'Problem' : 'Brief'}</h3>
                    </div>
                    <div className="panel-body">
                        <SessionBrief
                            interviewType={interviewType}
                            problem={problem}
                            duration={duration}
                            resumeFileName={resumeFileName}
                            targetRole={targetRole}
                            interviewerMood={interviewerMood}
                        />
                    </div>
                </div>

                <div className="interview-panel panel-editor">
                    <div className="panel-header">
                        <h3>{isCodingInterview ? 'Editor' : 'Notes'}</h3>
                        {isCodingInterview && (
                            <div className="panel-header-actions">
                                <button
                                    className="panel-header-btn"
                                    onClick={() => setEditorExpanded(!editorExpanded)}
                                    title={editorExpanded ? 'Collapse' : 'Expand'}
                                >
                                    {editorExpanded ? 'Close' : 'Expand'}
                                </button>
                            </div>
                        )}
                    </div>

                    {isCodingInterview ? (
                        <>
                            <div className="editor-container">
                                <Editor
                                    height="100%"
                                    language={LANG_MAP[language] || 'python'}
                                    value={code}
                                    onChange={handleCodeChange}
                                    theme="vs-dark"
                                    options={{
                                        fontSize: 13,
                                        fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                                        minimap: { enabled: false },
                                        padding: { top: 10 },
                                        scrollBeyondLastLine: false,
                                        smoothScrolling: true,
                                        cursorBlinking: 'smooth',
                                        renderLineHighlight: 'all',
                                        bracketPairColorization: { enabled: true },
                                        wordWrap: 'on',
                                        lineNumbers: 'on',
                                        glyphMargin: false,
                                        folding: true,
                                        lineDecorationsWidth: 0,
                                        lineNumbersMinChars: 3,
                                    }}
                                />
                            </div>
                            <div className="editor-actions">
                                <button
                                    className="btn btn-primary btn-sm"
                                    onClick={handleRunCode}
                                    disabled={isRunning || isRunningAll}
                                >
                                    {isRunning ? 'Running...' : 'Run'}
                                </button>
                                {problem?.examples?.length > 0 && (
                                    <button
                                        className="btn btn-sm"
                                        onClick={handleRunAllExamples}
                                        disabled={isRunning || isRunningAll}
                                        title={`Run all ${problem.examples.length} parsed examples`}
                                    >
                                        {isRunningAll ? 'Running All...' : `Run All Examples (${problem.examples.length})`}
                                    </button>
                                )}
                                <button
                                    className="btn btn-sm"
                                    onClick={() => sendMessage('Can you review my current code?')}
                                    disabled={isLoading}
                                >
                                    Review
                                </button>
                                <button
                                    className={`btn btn-sm ${showTestCases ? 'btn-active' : ''}`}
                                    onClick={() => setShowTestCases((prev) => !prev)}
                                    type="button"
                                >
                                    {showTestCases ? 'Hide Test Input' : 'Test Input'}
                                </button>
                            </div>
                            {showTestCases && (
                                <div className="testcase-panel">
                                    {problem?.examples?.length > 0 && (
                                        <div className="testcase-examples">
                                            {problem.examples.map((_, idx) => (
                                                <button
                                                    key={idx}
                                                    type="button"
                                                    className={`btn btn-sm ${selectedExampleIdx === idx ? 'btn-primary' : ''}`}
                                                    onClick={() => handleSelectExample(idx)}
                                                >
                                                    Example {idx + 1}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                    <div className="testcase-grid">
                                        <div className="testcase-field">
                                            <label>Stdin (Program Input)</label>
                                            <textarea
                                                rows={3}
                                                value={customStdin}
                                                onChange={(e) => setCustomStdin(e.target.value)}
                                                placeholder="Raw stdin passed to your program..."
                                            />
                                        </div>
                                        <div className="testcase-field">
                                            <label>Expected Stdout (Optional)</label>
                                            <textarea
                                                rows={3}
                                                value={customExpected}
                                                onChange={(e) => setCustomExpected(e.target.value)}
                                                placeholder="Expected stdout to check Accepted vs Wrong Answer..."
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                            {batchResults && (
                                <div className="editor-output batch-results-panel">
                                    {batchResults.loading ? (
                                        <div className="output-info">
                                            &gt; Running all {problem?.examples?.length || 0} examples...
                                        </div>
                                    ) : (
                                        <>
                                            <div className="batch-summary-bar">
                                                <span className={`batch-summary-status ${batchResults.allPassed ? 'batch-pass' : 'batch-fail'}`}>
                                                    {batchResults.allPassed
                                                        ? `✓ All ${batchResults.totalCount} Examples Passed`
                                                        : `${batchResults.passedCount}/${batchResults.totalCount} Examples Passed`}
                                                </span>
                                                <div className="batch-case-pills">
                                                    {batchResults.results.map((c, idx) => (
                                                        <button
                                                            key={c.case_index}
                                                            type="button"
                                                            className={`batch-case-pill ${c.passed ? 'pill-pass' : 'pill-fail'} ${activeBatchCaseIdx === idx ? 'pill-active' : ''}`}
                                                            onClick={() => setActiveBatchCaseIdx(idx)}
                                                        >
                                                            Case {c.case_index} {c.passed ? '✓' : '✗'}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                            {batchResults.results[activeBatchCaseIdx] && (() => {
                                                const activeCase = batchResults.results[activeBatchCaseIdx];
                                                const errText = [activeCase.compile_output, activeCase.stderr, activeCase.message].filter(Boolean).join('\n');
                                                return (
                                                    <div className="batch-case-detail">
                                                        <div className="batch-detail-meta">
                                                            <strong className={activeCase.passed ? 'output-success' : 'output-error'}>
                                                                [{activeCase.status.toUpperCase()}]
                                                            </strong>
                                                            {activeCase.time && (
                                                                <span className="output-stats">
                                                                    {activeCase.time}s | {activeCase.memory} KB
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="batch-detail-row">
                                                            <span className="output-caption">Input:</span>
                                                            <pre className="output-text">{activeCase.stdin || '(empty)'}</pre>
                                                        </div>
                                                        {errText ? (
                                                            <div className="batch-detail-row">
                                                                <span className="output-caption">Error:</span>
                                                                <pre className="output-text output-error">{errText}</pre>
                                                            </div>
                                                        ) : (
                                                            <div className="batch-detail-row">
                                                                <span className="output-caption">Output:</span>
                                                                <pre className="output-text">{activeCase.stdout || '(no output)'}</pre>
                                                            </div>
                                                        )}
                                                        {!activeCase.passed && activeCase.expected && (
                                                            <div className="batch-detail-row">
                                                                <span className="output-caption">Expected:</span>
                                                                <pre className="output-text">{activeCase.expected}</pre>
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                        </>
                                    )}
                                </div>
                            )}
                            {output && (
                                <div className="editor-output">
                                    <div className={`output-${output.type}`}>
                                        {output.label && (
                                            <strong className="output-label">
                                                [{output.label}]
                                            </strong>
                                        )}
                                        {!output.label && output.status && (
                                            <strong>[{output.status}] </strong>
                                        )}
                                        <pre className="output-text">{output.text}</pre>
                                        {output.expected && (
                                            <div className="output-expected">
                                                <span className="output-caption">Expected:</span>
                                                <pre className="output-text">{output.expected}</pre>
                                            </div>
                                        )}
                                        {output.time && (
                                            <span className="output-stats">
                                                {output.time}s | {output.memory} KB
                                            </span>
                                        )}
                                    </div>
                                </div>
                            )}
                        </>
                    ) : (
                        <div className="notes-shell">
                            <div className="notes-intro">
                                Keep quick notes here while answering. This stays local and helps you track stories, metrics, and follow-ups during the interview.
                            </div>
                            <textarea
                                className="textarea notes-area"
                                value={notes}
                                onChange={(event) => setNotes(event.target.value)}
                                placeholder={sessionCopy.notePlaceholder}
                            />
                        </div>
                    )}
                </div>

                <div className="interview-panel panel-chat">
                    <div className="panel-header">
                        <h3>
                            Chat
                            {isSpeaking && (
                                <span style={{ marginLeft: 8 }}><Waveform active={true} /></span>
                            )}
                        </h3>
                        {liveError && liveEnabled && <span className="panel-status-text">{liveError}</span>}
                    </div>
                    <div className="chat-messages">
                        {messages.map((message, index) => (
                            <div key={`${message.timestamp}-${index}`} className={`chat-msg ${message.role === 'ai' ? 'ai' : 'user'}`}>
                                <div className="chat-msg-header">
                                    <span>{message.role === 'ai' ? 'Interviewer' : 'You'}</span>
                                    <span className="chat-msg-time">
                                        {formatTimestamp(message.timestamp)}
                                    </span>
                                </div>
                                <div className="chat-msg-body">
                                    {message.role === 'ai' ? (
                                        <ReactMarkdown>{message.text}</ReactMarkdown>
                                    ) : (
                                        <span>{message.text}</span>
                                    )}
                                </div>
                                {message.role === 'ai' && (
                                    <button
                                        className="chat-voice-btn"
                                        onClick={() => speakMessage(message.text)}
                                    >
                                        Play
                                    </button>
                                )}
                            </div>
                        ))}
                        {isLoading && (
                            <div className="typing-indicator">
                                <span className="typing-cursor" />
                            </div>
                        )}
                        <div ref={chatEndRef} />
                    </div>
                    <div className="chat-input-area">
                        <div className="chat-input-prompt">&gt;</div>
                        {liveEnabled && liveSupported && (
                            <button
                                className={`mic-btn ${isMicActive ? 'recording' : ''}`}
                                onClick={() => void toggleMicrophone()}
                                title={isMicActive ? 'Mute microphone' : 'Start live microphone'}
                            >
                                o
                            </button>
                        )}
                        <input
                            className="input"
                            placeholder={isLiveConnected ? 'type or interrupt with your voice...' : liveEnabled ? 'type while Gemini Live reconnects...' : 'type your response...'}
                            value={inputText}
                            onChange={(event) => setInputText(event.target.value)}
                            onKeyDown={(event) => event.key === 'Enter' && handleSend()}
                            disabled={isLoading}
                        />
                        <button
                            className="btn btn-primary btn-sm"
                            onClick={handleSend}
                            disabled={isLoading || !inputText.trim()}
                            style={{ margin: 4 }}
                        >
                            Send
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

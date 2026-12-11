import { useEffect, useRef, useState } from 'react';

import {
    fetchProblem,
    listProblems,
    getDefaultResume,
    saveDefaultResume,
    deleteDefaultResume,
} from '../api';
import { useAuthContext } from '../contexts/AuthContext';

const INTERVIEW_TYPES = [
    {
        id: 'coding',
        label: 'Coding DSA',
        title: 'Coding Interview',
        desc: 'Live LeetCode problem solving with code editor and follow-ups',
    },
    {
        id: 'resume',
        label: 'Resume Deep Dive',
        title: 'Resume Deep Dive',
        desc: 'Deep resume questions, theory on mentioned topics, and detailed feedback',
    },
    {
        id: 'hr',
        label: 'HR Interview',
        title: 'HR Interview',
        desc: 'Real HR-style behavioral round grounded in your resume',
    },
];

const MOODS = [
    { id: 'friendly', label: 'Friendly', desc: 'Warm and supportive' },
    { id: 'strict', label: 'Strict', desc: 'Rigorous and demanding' },
    { id: 'socratic', label: 'Socratic', desc: 'Question-driven' },
    { id: 'encouraging', label: 'Encouraging', desc: 'Confidence-building' },
    { id: 'google', label: 'Google', desc: 'Process and complexity' },
];

const DURATIONS = [
    { min: 5, label: '5 min' },
    { min: 10, label: '10 min' },
    { min: 15, label: '15 min' },
    { min: 30, label: '30 min' },
    { min: 45, label: '45 min' },
    { min: 60, label: '60 min' },
];

function getMaxQuestions(durationMin) {
    if (durationMin <= 30) return 1;
    if (durationMin <= 45) return 2;
    return 3;
}

function getDefaultQuestions(durationMin) {
    if (durationMin <= 30) return 1;
    if (durationMin <= 45) return 2;
    return 3;
}

const CONVERSATION_MODES = [
    {
        id: 'live',
        label: 'Gemini Live',
        desc: 'Interruptible real-time audio',
    },
    {
        id: 'standard',
        label: 'Standard Voice',
        desc: 'Turn-based chat with TTS',
    },
];

const LANGUAGES = [
    { id: 'python3', label: 'Python', langId: 71 },
    { id: 'javascript', label: 'JavaScript', langId: 63 },
    { id: 'java', label: 'Java', langId: 62 },
    { id: 'cpp', label: 'C++', langId: 54 },
    { id: 'typescript', label: 'TypeScript', langId: 74 },
    { id: 'go', label: 'Go', langId: 60 },
];

const TERMINAL_LINES = [
    { text: '> interview.init()', cls: 'accent', delay: 300 },
    { text: '  Connecting to AI interviewer...', cls: 'muted', delay: 900 },
    { text: '  Loading interview modes...', cls: 'muted', delay: 1500 },
    { text: '  [ok] Session ready', cls: 'accent', delay: 2200 },
    { text: '', cls: '', delay: 2600 },
    { text: '> config.preview({', cls: 'bright', delay: 3000 },
    { text: '    modes: ["coding", "resume", "hr"],', cls: '', delay: 3400 },
    { text: '    ai: "adaptive_interviewer",', cls: '', delay: 3800 },
    { text: '    features: [', cls: '', delay: 4200 },
    { text: '      "real_time_feedback",', cls: '', delay: 4500 },
    { text: '      "resume_deep_dive",', cls: '', delay: 4800 },
    { text: '      "voice_interaction"', cls: '', delay: 5100 },
    { text: '    ]', cls: '', delay: 5300 },
    { text: '  })', cls: 'bright', delay: 5500 },
    { text: '', cls: '', delay: 5800 },
    { text: '> Awaiting candidate...', cls: 'accent', delay: 6200 },
];

const ACCEPTED_RESUME_EXTENSIONS = ['pdf', 'txt', 'md'];

function inferMimeType(fileName, browserMimeType) {
    if (browserMimeType && browserMimeType !== 'application/octet-stream') {
        return browserMimeType;
    }

    const ext = (fileName.split('.').pop() || '').toLowerCase();
    if (ext === 'pdf') return 'application/pdf';
    if (ext === 'md') return 'text/markdown';
    return 'text/plain';
}

function formatFileSize(bytes) {
    if (!bytes) return '0 KB';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';

    for (let index = 0; index < bytes.length; index += chunkSize) {
        const chunk = bytes.subarray(index, index + chunkSize);
        binary += String.fromCharCode(...chunk);
    }

    return btoa(binary);
}

function TerminalPreview() {
    const [visibleLines, setVisibleLines] = useState([]);

    useEffect(() => {
        const timers = TERMINAL_LINES.map((line) =>
            setTimeout(() => {
                setVisibleLines((prev) => [...prev, line]);
            }, line.delay)
        );
        return () => timers.forEach(clearTimeout);
    }, []);

    return (
        <div className="terminal-window" style={{ animation: 'slideInRight 0.8s ease-out' }}>
            <div className="terminal-titlebar">
                <div className="terminal-dots">
                    <span className="terminal-dot red" />
                    <span className="terminal-dot yellow" />
                    <span className="terminal-dot green" />
                </div>
                <span>interview-session</span>
            </div>
            <div className="terminal-body">
                {visibleLines.map((line, index) => (
                    <div key={`${line.delay}-${index}`} className={`terminal-line ${line.cls}`}>
                        {line.text || '\u00A0'}
                    </div>
                ))}
                <span className="terminal-cursor">_</span>
            </div>
        </div>
    );
}

export default function SetupPage({ onStart, onBack, defaultType }) {
    const [interviewType, setInterviewType] = useState(defaultType || 'coding');
    const [url, setUrl] = useState('');
    const [problem, setProblem] = useState(null);
    const [problems, setProblems] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [mood, setMood] = useState('friendly');
    const [duration, setDuration] = useState(10);
    const [numQuestions, setNumQuestions] = useState(1);
    const [conversationMode, setConversationMode] = useState('live');
    const [language, setLanguage] = useState('python3');
    const [showBrowse, setShowBrowse] = useState(false);
    const [targetRole, setTargetRole] = useState('');
    const [resumeFile, setResumeFile] = useState(null);
    const [resumeLoading, setResumeLoading] = useState(false);
    const [resumeError, setResumeError] = useState('');
    const [hasSavedResume, setHasSavedResume] = useState(false);
    const [resumeSaving, setResumeSaving] = useState(false);
    const [resumeSaveMsg, setResumeSaveMsg] = useState('');
    const fileInputRef = useRef(null);

    // Mandatory per-session Gemini API key
    const [apiKeyInput, setApiKeyInput] = useState('');
    const [showKeyText, setShowKeyText] = useState(false);
    const { getToken } = useAuthContext();

    const currentInterview = INTERVIEW_TYPES.find((item) => item.id === interviewType) || INTERVIEW_TYPES[0];
    const selectedLanguage = LANGUAGES.find((item) => item.id === language);
    const isCodingInterview = interviewType === 'coding';
    const liveEligible = duration <= 10;
    const hasApiKey = Boolean(apiKeyInput.trim());
    const canStart = hasApiKey && (isCodingInterview ? Boolean(problem) && !loading : Boolean(resumeFile) && !resumeLoading);

    useEffect(() => {
        listProblems()
            .then((res) => setProblems(res.problems || []))
            .catch(() => {});
        // Load saved default resume
        (async () => {
            try {
                const token = getToken ? await getToken() : null;
                if (token) {
                    const resumeRes = await getDefaultResume(token).catch(() => null);
                    if (resumeRes?.has_resume && resumeRes?.resume_file) {
                        setHasSavedResume(true);
                        setResumeFile({
                            ...resumeRes.resume_file,
                            size: Math.round((resumeRes.resume_file.data_base64?.length || 0) * 0.75),
                            fromProfile: true,
                        });
                        if (resumeRes.target_role) {
                            setTargetRole(resumeRes.target_role);
                        }
                    } else if (resumeRes?.target_role) {
                        setTargetRole(resumeRes.target_role);
                    }
                }
            } catch { /* ignore */ }
        })();
    }, []);

    useEffect(() => {
        setError('');
        setResumeError('');
        if (!isCodingInterview) {
            setShowBrowse(false);
        }
    }, [isCodingInterview]);

    useEffect(() => {
        if (!liveEligible && conversationMode === 'live') {
            setConversationMode('standard');
        }
    }, [conversationMode, liveEligible]);

    // When duration changes, reset question count to the constrained default
    useEffect(() => {
        const maxQ = getMaxQuestions(duration);
        setNumQuestions((prev) => Math.min(prev, maxQ) || getDefaultQuestions(duration));
    }, [duration]);

    const handleFetch = async () => {
        if (!url.trim()) return;
        setLoading(true);
        setError('');
        try {
            const res = await fetchProblem(url.trim());
            if (res.success) {
                setProblem(res.problem);
            } else {
                setError('Failed to load problem.');
            }
        } catch {
            setError('Could not fetch the problem. Check the URL and try again.');
        } finally {
            setLoading(false);
        }
    };

    const handleSelectProblem = async (selectedProblem) => {
        setUrl(selectedProblem.url);
        setLoading(true);
        setError('');
        try {
            const res = await fetchProblem(selectedProblem.url);
            if (res.success) {
                setProblem(res.problem);
                setShowBrowse(false);
            }
        } catch {
            setError('Could not fetch the problem.');
        } finally {
            setLoading(false);
        }
    };

    const handleResumeUpload = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';

        if (!file) return;

        const extension = (file.name.split('.').pop() || '').toLowerCase();
        if (!ACCEPTED_RESUME_EXTENSIONS.includes(extension)) {
            setResumeError('Upload a PDF, TXT, or MD resume file.');
            return;
        }

        setResumeLoading(true);
        setResumeError('');

        try {
            const buffer = await file.arrayBuffer();
            setResumeFile({
                name: file.name,
                mime_type: inferMimeType(file.name, file.type),
                data_base64: arrayBufferToBase64(buffer),
                size: file.size,
                fromProfile: false,
            });
            setResumeSaveMsg('');
        } catch {
            setResumeError('Could not read the selected resume file.');
        } finally {
            setResumeLoading(false);
        }
    };

    const handleSaveDefaultResume = async () => {
        if (!resumeFile) return;
        setResumeSaving(true);
        setResumeSaveMsg('');
        setResumeError('');
        try {
            const token = getToken ? await getToken() : null;
            await saveDefaultResume(
                {
                    name: resumeFile.name,
                    mime_type: resumeFile.mime_type,
                    data_base64: resumeFile.data_base64,
                    target_role: targetRole.trim(),
                },
                token
            );
            setHasSavedResume(true);
            setResumeFile((prev) => (prev ? { ...prev, fromProfile: true } : prev));
            setResumeSaveMsg('✓ Saved to profile for 1-click start');
        } catch (err) {
            setResumeError(err?.message || 'Failed to save default resume.');
        } finally {
            setResumeSaving(false);
        }
    };

    const handleDeleteDefaultResume = async () => {
        setResumeSaving(true);
        setResumeSaveMsg('');
        try {
            const token = getToken ? await getToken() : null;
            await deleteDefaultResume(token);
            setHasSavedResume(false);
            if (resumeFile?.fromProfile) {
                setResumeFile(null);
            }
            setResumeSaveMsg('Saved resume removed from profile');
        } catch {
            setResumeError('Failed to remove saved resume.');
        } finally {
            setResumeSaving(false);
        }
    };

    const handleStart = () => {
        if (!canStart) return;

        const setupConfig = {
            interview_type: interviewType,
            language,
            languageId: selectedLanguage?.langId || 71,
            duration_minutes: duration,
            interviewer_mood: mood,
            difficulty_level: problem?.difficulty?.toLowerCase() || 'medium',
            target_role: targetRole.trim(),
            conversation_mode: liveEligible ? conversationMode : 'standard',
            sessionTitle: isCodingInterview ? problem.title : currentInterview.title,
            sessionLabel: currentInterview.label,
            resumeFileName: resumeFile?.name || '',
            num_questions: numQuestions,
            user_gemini_api_key: apiKeyInput.trim(),
        };

        if (isCodingInterview) {
            onStart({
                ...setupConfig,
                problem,
            });
            return;
        }

        onStart({
            ...setupConfig,
            problem: null,
            resume_file: resumeFile,
            resume_text: '',
        });
    };

    const getDifficultyClass = (difficulty) => {
        const normalized = (difficulty || '').toLowerCase();
        if (normalized === 'easy') return 'badge-easy';
        if (normalized === 'hard') return 'badge-hard';
        return 'badge-medium';
    };

    const renderProblemSection = () => (
        <div className="config-section">
            <div className="config-label">
                <span className="num">02</span> Problem
            </div>
            <div className="url-input-group">
                <div className="url-prompt">&gt;</div>
                <input
                    className="input"
                    placeholder="paste leetcode url..."
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    onKeyDown={(event) => event.key === 'Enter' && handleFetch()}
                />
                <button
                    className="btn btn-primary"
                    onClick={handleFetch}
                    disabled={loading || !url.trim()}
                >
                    {loading ? 'Loading...' : 'Load'}
                </button>
            </div>

            <div style={{ marginTop: 10 }}>
                <button
                    className="btn btn-sm"
                    onClick={() => setShowBrowse(!showBrowse)}
                >
                    {showBrowse ? '[x] Close' : '[+] Browse Problems'}
                </button>
            </div>

            {showBrowse && problems.length > 0 && (
                <div className="problems-list">
                    {problems.map((item, index) => (
                        <div
                            key={`${item.slug}-${index}`}
                            className={`problem-row ${problem?.slug === item.slug ? 'selected' : ''}`}
                            onClick={() => handleSelectProblem(item)}
                        >
                            <span className="problem-row-title">{item.title}</span>
                            <div className="problem-row-meta">
                                <span className={`badge ${getDifficultyClass(item.difficulty)}`}>
                                    {item.difficulty}
                                </span>
                                <div className="problem-row-tags">
                                    {item.tags?.slice(0, 2).map((tag) => (
                                        <span key={tag} className="problem-tag">{tag}</span>
                                    ))}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {error && (
                <p className="config-error">
                    ERR: {error}
                </p>
            )}

            {problem && (
                <div className="problem-preview">
                    <h4>
                        {problem.title}
                        <span className={`badge ${getDifficultyClass(problem.difficulty)}`}>
                            {problem.difficulty}
                        </span>
                    </h4>
                    <div className="problem-tags">
                        {problem.tags?.map((tag) => (
                            <span key={tag} className="problem-tag">{tag}</span>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );

    const renderResumeSection = () => (
        <div className="config-section">
            <div className="config-label">
                <span className="num">02</span> Resume Setup
            </div>

            <div className="resume-upload-row">
                <button
                    className="btn btn-primary"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={resumeLoading}
                >
                    {resumeLoading ? 'Uploading...' : 'Upload Resume'}
                </button>
                <span className="resume-upload-help">
                    PDF, TXT, or MD. The interviewer will use it for real resume and HR follow-ups.
                </span>
            </div>

            <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md"
                onChange={handleResumeUpload}
                style={{ display: 'none' }}
            />

            <div className="resume-role-row">
                <label className="label" htmlFor="target-role">
                    Target Role (Optional)
                </label>
                <input
                    id="target-role"
                    className="input"
                    placeholder="ex. Software Engineer Intern"
                    value={targetRole}
                    onChange={(event) => setTargetRole(event.target.value)}
                />
            </div>

            {resumeError && (
                <p className="config-error">
                    ERR: {resumeError}
                </p>
            )}

            {resumeFile && (
                <div className="problem-preview">
                    <h4>
                        {resumeFile.name}
                        {resumeFile.fromProfile && (
                            <span className="badge badge-easy" style={{ marginLeft: 8 }}>Saved on Profile</span>
                        )}
                    </h4>
                    <div className="resume-preview-meta">
                        <span>{resumeFile.mime_type}</span>
                        <span>{formatFileSize(resumeFile.size)}</span>
                        {targetRole.trim() && <span>{targetRole.trim()}</span>}
                    </div>
                    <div className="problem-tags">
                        <span className="problem-tag">Resume Ready</span>
                        <span className="problem-tag">Real Interview Mode</span>
                        <span className="problem-tag">
                            {interviewType === 'resume' ? 'Theory Follow-ups' : 'Behavioral Round'}
                        </span>
                    </div>
                    <div className="resume-profile-actions">
                        <button
                            type="button"
                            className="btn btn-sm"
                            onClick={handleSaveDefaultResume}
                            disabled={resumeSaving}
                        >
                            {resumeSaving ? 'Saving...' : hasSavedResume ? 'Update Saved Resume & Role' : 'Save as Default Resume & Role'}
                        </button>
                        {hasSavedResume && (
                            <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                onClick={handleDeleteDefaultResume}
                                disabled={resumeSaving}
                            >
                                Remove Saved
                            </button>
                        )}
                        {resumeSaveMsg && <span className="resume-save-msg">{resumeSaveMsg}</span>}
                    </div>
                </div>
            )}
        </div>
    );

    const startHint = !hasApiKey
        ? 'Paste your Gemini API key to begin'
        : isCodingInterview
            ? problem
                ? `Ready - ${problem.title} / ${selectedLanguage?.label} / ${duration} min / ${numQuestions} Q / ${(liveEligible ? conversationMode : 'standard').replace('-', ' ')}`
                : 'Load a problem to begin'
            : resumeFile
                ? `Ready - ${currentInterview.label} / ${resumeFile.name} / ${duration} min / ${numQuestions} Q / ${(liveEligible ? conversationMode : 'standard').replace('-', ' ')}`
                : 'Upload a resume to begin';

    return (
        <div className="setup-page page-scroll">
            <div className="setup-grid">
                <div className="setup-left">
                    {onBack && (
                        <button className="btn btn-sm" onClick={onBack} style={{ marginBottom: 16, alignSelf: 'flex-start' }}>
                            ← Dashboard
                        </button>
                    )}
                    <div className="setup-eyebrow">AI-Powered Mock Interviews</div>
                    <h1 className="setup-title">
                        Practice<br />
                        coding,<br />
                        resume,<br />
                        <span className="accent">and HR rounds.</span>
                    </h1>
                    <p className="setup-subtitle">
                        Real-time adaptive interviewer. Voice interaction. Live coding,
                        resume deep dives, and realistic HR rounds with instant feedback.
                        Configure your session below and start practicing.
                    </p>

                    <div className="setup-status-bar">
                        <div className="status-item">
                            <span className="status-dot" />
                            System Online
                        </div>
                        <div className="status-item">
                            <span className="status-dot" />
                            AI Ready
                        </div>
                        <div className="status-item">
                            <span className="status-dot" />
                            {INTERVIEW_TYPES.length} Modes
                        </div>
                        <div className="status-item">
                            <span className="status-dot" />
                            {problems.length} Problems
                        </div>
                    </div>
                </div>

                <div className="setup-right">
                    <TerminalPreview />
                </div>
            </div>

            <div className="setup-config">
                <div className="config-section">
                    <div className="config-label">
                        <span className="num">01</span> Interview Mode
                    </div>
                    <div className="option-row">
                        {INTERVIEW_TYPES.map((item) => (
                            <button
                                key={item.id}
                                className={`option-btn option-btn-wide ${interviewType === item.id ? 'selected' : ''}`}
                                onClick={() => setInterviewType(item.id)}
                            >
                                {item.label}
                                <span className="option-sub">{item.desc}</span>
                            </button>
                        ))}
                    </div>
                </div>

                {isCodingInterview ? renderProblemSection() : renderResumeSection()}

                {isCodingInterview && (
                    <div className="config-section">
                        <div className="config-label">
                            <span className="num">03</span> Language
                        </div>
                        <div className="option-row">
                            {LANGUAGES.map((item) => (
                                <button
                                    key={item.id}
                                    className={`option-btn ${language === item.id ? 'selected' : ''}`}
                                    onClick={() => setLanguage(item.id)}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                <div className="config-section">
                    <div className="config-label">
                        <span className="num">{isCodingInterview ? '04' : '03'}</span> Duration
                    </div>
                    <div className="option-row">
                        {DURATIONS.map((item) => (
                            <button
                                key={item.min}
                                className={`option-btn ${duration === item.min ? 'selected' : ''}`}
                                onClick={() => setDuration(item.min)}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>
                    <p className="config-inline-note">
                        All session lengths are available. Gemini Live can be selected only for 5- and 10-minute sessions.
                    </p>
                </div>

                <div className="config-section">
                    <div className="config-label">
                        <span className="num">{isCodingInterview ? '05' : '04'}</span> Conversation Tech
                    </div>
                    <div className="option-row">
                        {CONVERSATION_MODES.map((item) => {
                            const disabled = item.id === 'live' && !liveEligible;
                            const selected = (liveEligible ? conversationMode : 'standard') === item.id;

                            return (
                                <button
                                    key={item.id}
                                    className={`option-btn ${selected ? 'selected' : ''}`}
                                    onClick={() => setConversationMode(item.id)}
                                    disabled={disabled}
                                    title={disabled ? 'Gemini Live is available only for 5- and 10-minute sessions.' : item.desc}
                                >
                                    {item.label}
                                    <span className="option-sub">
                                        {disabled ? 'Available only for 5 or 10 min' : item.desc}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                    <p className="config-inline-note">
                        Choose `Gemini Live` for the hackathon-ready interruptible demo. Longer sessions automatically use the standard turn-based voice flow.
                    </p>
                </div>

                <div className="config-section">
                    <div className="config-label">
                        <span className="num">{isCodingInterview ? '06' : '05'}</span> Number of Questions
                    </div>
                    <div className="option-row">
                        {[1, 2, 3].map((q) => {
                            const maxQ = getMaxQuestions(duration);
                            const disabled = q > maxQ;
                            return (
                                <button
                                    key={q}
                                    className={`option-btn ${numQuestions === q ? 'selected' : ''}`}
                                    onClick={() => setNumQuestions(q)}
                                    disabled={disabled}
                                    title={disabled ? `Max ${maxQ} question${maxQ > 1 ? 's' : ''} for ${duration} min` : `${q} question${q > 1 ? 's' : ''}`}
                                >
                                    {q} {q === 1 ? 'Question' : 'Questions'}
                                    <span className="option-sub">
                                        {disabled ? `Requires >${duration} min` : q === getDefaultQuestions(duration) ? 'Recommended' : ''}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                    <p className="config-inline-note">
                        {duration <= 30 ? 'Short sessions support 1 deep question.' : duration <= 45 ? 'Up to 2 questions for 45 min sessions.' : 'Up to 3 questions for 60 min sessions.'} The AI will pace transitions between questions automatically.
                    </p>
                </div>

                <div className="config-section">
                    <div className="config-label">
                        <span className="num">{isCodingInterview ? '07' : '06'}</span> Interviewer Style
                    </div>
                    <div className="option-row">
                        {MOODS.map((item) => (
                            <button
                                key={item.id}
                                className={`option-btn ${mood === item.id ? 'selected' : ''}`}
                                onClick={() => setMood(item.id)}
                            >
                                {item.label}
                                <span className="option-sub">{item.desc}</span>
                            </button>
                        ))}
                    </div>
                </div>

                <div className="config-section">
                    <div className="config-label">
                        <span className="num">{isCodingInterview ? '08' : '07'}</span> Gemini API Key <span className="weak-tag" style={{ marginLeft: 6 }}>REQUIRED</span>
                    </div>

                    <div className="api-key-section">
                        <p className="config-inline-note" style={{ marginBottom: 10 }}>
                            Paste your own Gemini API key for this interview session. It is used only in memory for this session.
                        </p>

                        <div className="api-key-input-row">
                            <input
                                className="input"
                                type={showKeyText ? 'text' : 'password'}
                                placeholder="Paste your Gemini API key (AIza...)..."
                                value={apiKeyInput}
                                onChange={(e) => setApiKeyInput(e.target.value)}
                                autoComplete="off"
                            />
                            <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setShowKeyText((prev) => !prev)}
                            >
                                {showKeyText ? 'Hide' : 'Show'}
                            </button>
                        </div>
                    </div>
                </div>

                <div className="start-section">
                    <span className="start-hint">
                        {startHint}
                    </span>
                    <button
                        className="btn btn-primary btn-lg"
                        onClick={handleStart}
                        disabled={!canStart}
                    >
                        Start {currentInterview.label} -&gt;
                    </button>
                </div>
            </div>
        </div>
    );
}

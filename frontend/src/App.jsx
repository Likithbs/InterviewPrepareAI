import { useState } from 'react';

import './index.css';
import { useAuthContext } from './contexts/AuthContext';
import SetupPage from './pages/SetupPage';
import InterviewPage from './pages/InterviewPage';
import SummaryPage from './pages/SummaryPage';
import SignInPage from './pages/SignInPage';
import SignUpPage from './pages/SignUpPage';
import DashboardPage from './pages/DashboardPage';
import HistoryPage from './pages/HistoryPage';
import { useInterview } from './hooks/useInterview';

function AuthenticatedApp() {
  const { getToken } = useAuthContext();
  const [screen, setScreen] = useState('dashboard'); // dashboard | interview-setup | interview | summary | history | history-detail
  const [config, setConfig] = useState(null);
  const [navProps, setNavProps] = useState({});
  const interview = useInterview(getToken);

  const handleNavigate = (target, props = {}) => {
    setNavProps(props);

    if (target === 'interview') {
      setScreen('interview-setup');
    } else if (target === 'dashboard') {
      setScreen('dashboard');
    } else if (target === 'history') {
      setScreen('history');
    } else if (target === 'history-detail') {
      setScreen('history-detail');
    } else {
      setScreen(target);
    }
  };

  const handleStart = async (setupConfig) => {
    try {
      await interview.start({
        interview_type: setupConfig.interview_type,
        problem: setupConfig.problem,
        language: setupConfig.language,
        duration_minutes: setupConfig.duration_minutes,
        interviewer_mood: setupConfig.interviewer_mood,
        difficulty_level: setupConfig.difficulty_level,
        resume_file: setupConfig.resume_file,
        resume_text: setupConfig.resume_text,
        target_role: setupConfig.target_role,
        conversation_mode: setupConfig.conversation_mode,
        num_questions: setupConfig.num_questions,
        user_gemini_api_key: setupConfig.user_gemini_api_key,
      });
      setConfig(setupConfig);
      setScreen('interview');
    } catch (err) {
      alert(err?.message || 'Failed to start interview. Make sure the backend is running.');
    }
  };

  const handleEnd = () => {
    setScreen('summary');
  };

  const handleBackToDashboard = () => {
    setScreen('dashboard');
    setConfig(null);
  };

  // -- Render screens --

  if (screen === 'interview' && config) {
    return (
      <InterviewPage
        interviewType={config.interview_type}
        problem={config.problem}
        language={config.language}
        languageId={config.languageId}
        duration={config.duration_minutes}
        numQuestions={config.num_questions || 1}
        interviewerMood={config.interviewer_mood}
        sessionTitle={config.sessionTitle}
        sessionLabel={config.sessionLabel}
        resumeFileName={config.resumeFileName}
        targetRole={config.target_role}
        interview={interview}
        onEnd={handleEnd}
      />
    );
  }

  if (screen === 'summary') {
    return (
      <SummaryPage
        summary={interview.summary}
        scorecard={interview.scorecard}
        sessionId={interview.sessionId}
        interviewType={config?.interview_type}
        sessionTitle={config?.sessionTitle}
        onNewSession={() => {
          setConfig(null);
          setNavProps({ defaultType: config?.interview_type });
          setScreen('interview-setup');
        }}
        onViewTranscript={() => {
          if (interview.sessionId) {
            handleNavigate('history-detail', { sessionKey: interview.sessionId });
          } else {
            handleNavigate('history');
          }
        }}
        onDashboard={handleBackToDashboard}
      />
    );
  }

  if (screen === 'interview-setup') {
    return (
      <SetupPage
        onStart={handleStart}
        defaultType={navProps.defaultType}
        onBack={() => setScreen('dashboard')}
      />
    );
  }

  if (screen === 'history' || screen === 'history-detail') {
    return (
      <HistoryPage
        onNavigate={handleNavigate}
        initialSessionKey={screen === 'history-detail' ? navProps.sessionKey : null}
      />
    );
  }

  // Default: Dashboard
  return <DashboardPage onNavigate={handleNavigate} onQuickLaunch={handleStart} />;
}

function App() {
  const { isSignedIn, isLoaded } = useAuthContext();
  const [authScreen, setAuthScreen] = useState('sign-in');

  if (!isLoaded) {
    return (
      <div className="dashboard-page page-scroll">
        <div className="dashboard-loading">
          <div className="spinner" />
          <p>Checking your session...</p>
        </div>
      </div>
    );
  }

  if (!isSignedIn) {
    return authScreen === 'sign-up' ? (
      <SignUpPage onSwitchToSignIn={() => setAuthScreen('sign-in')} />
    ) : (
      <SignInPage onSwitchToSignUp={() => setAuthScreen('sign-up')} />
    );
  }

  return <AuthenticatedApp />;
}

export default App;

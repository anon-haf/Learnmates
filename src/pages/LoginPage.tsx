import { FormEvent, useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabaseClient';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, ArrowRight, CheckCircle, Eye, EyeOff, Loader2, LockKeyhole, Mail, FlaskConical, Dna, Rocket, Sigma, PieChart, Gauge, User, FileText, Settings, Check } from 'lucide-react';
import {
  getAvailableLevels,
  getAvailableBoardsForLevel,
  getAvailableSubjectsForLevelAndBoard,
  BoardKey,
} from '../utils/curriculumData';
import {
  ensureProfile,
  isValidDisplayName,
  isUsernameAvailable,
} from '../utils/authHelpers';
import { saveFavoriteSubjects } from '../utils/favoriteSubjects';
import { fetchProfile, getProfileUpdateIssues, saveFavoriteSubjectsForUser } from '../utils/profileSync';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Input, Button } from '@/components/ui';

const SUBJECT_ICONS: Record<string, React.ReactNode> = {
  'Chemistry': <FlaskConical className="" />,
  'Biology': <Dna className="" />,
  'Physics': <Rocket className="" />,
  'Mathematics': <Sigma className="" />,
  'Pure Mathematics': <Sigma className="" />,
  'Statistics': <PieChart className="" />,
  'Mechanics': <Gauge className="" />,

};



const BOARD_COLORS: Record<string, string> = {
  cambridge: 'bg-gray-800',
  edexcel: 'bg-gray-800',

};

const CambridgeLogo = () => (
  <img
    src="/logos/Cambridge.svg"
    alt="Cambridge Logo"
    className="w-9 h-9 text-white"
  />
);

const EdexcelLogo = () => (
  <img
    src="/logos/Pearson.svg"
    alt="Edexcel Logo"
    className="w-9 h-9 text-white"
  />
);

const GoogleIcon = () => (
  <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 48 48">
    <path fill="#4285F4" d="M43.6 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11c-.5 2.7-2 5-4.3 6.5v5.4h7c4.1-3.8 6.5-9.4 6.5-15.9z" />
    <path fill="#34A853" d="M24 44c5.9 0 10.9-2 14.5-5.5l-7-5.4c-2 1.3-4.5 2-7.5 2-5.7 0-10.5-3.8-12.2-8.9H4.6v5.6C8.2 39.2 15.5 44 24 44z" />
    <path fill="#FBBC05" d="M11.8 26.2c-.4-1.3-.7-2.7-.7-4.2s.3-2.9.7-4.2v-5.6H4.6C3.1 15.2 2.2 18.5 2.2 22s.9 6.8 2.4 9.8l5.6-4.3 1.6-1.3z" />
    <path fill="#EA4335" d="M24 9.6c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3C34.9 3.1 29.9 1 24 1 15.5 1 8.2 5.8 4.6 12.2l7.2 5.6C13.5 13.4 18.3 9.6 24 9.6z" />
  </svg>
);


const AQALogo = () => (
  <svg className="w-6 h-6 text-white" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M12 2C6.48 2 2 6.48 2 12C2 17.52 6.48 22 12 22C17.52 22 22 17.52 22 12C22 6.48 17.52 2 12 2ZM12 20C7.59 20 4 16.41 4 12C4 7.59 7.59 4 12 4C16.41 4 20 7.59 20 12C20 16.41 16.41 20 12 20Z" stroke="currentColor" strokeWidth="2.5" />
    <path d="M8 12H16M12 8V16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

const OCALogo = () => (
  <svg className="w-6 h-6 text-white" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M12 2C6.48 2 2 6.48 2 12C2 17.52 6.48 22 12 22C17.52 22 22 17.52 22 12C22 6.48 17.52 2 12 2ZM12 20C7.59 20 4 16.41 4 12C4 7.59 7.59 4 12 4C16.41 4 20 7.59 20 12C20 16.41 16.41 20 12 20Z" stroke="currentColor" strokeWidth="2.5" />
    <path d="M8 12L11 15L16 10" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const boardLogos: Record<BoardKey, () => React.ReactNode> = {
  cambridge: CambridgeLogo,
  edexcel: EdexcelLogo,
  aqa: AQALogo,
  ocr: OCALogo,
};

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const [isCreatingAccount, setIsCreatingAccount] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const { signIn, signUp, signInWithGoogle, verifyOtp, user: authUser, loading: authLoading } = useAuth();
  const [verificationToken, setVerificationToken] = useState('');
  const [showOtpInput, setShowOtpInput] = useState(false);
  const navigate = useNavigate();

  // Onboarding state - simplified steps
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [setupStep, setSetupStep] = useState<'username' | 'preferences' | 'terms' | 'complete'>('username');
  const [authUsername, setAuthUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authUsernameError, setAuthUsernameError] = useState('');
  const [authDisplayNameError, setAuthDisplayNameError] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [modalLevel, setModalLevel] = useState<string | null>(null);
  const [selectedBoards, setSelectedBoards] = useState<BoardKey[]>([]);
  const [selectedSession, setSelectedSession] = useState<string | null>(null);
  const [selectedSubjects, setSelectedSubjects] = useState<{ subject: string; board: BoardKey }[]>([]);

  // Validation patterns
  const usernameValidationPattern = /^[a-z0-9._-]{3,30}$/i;
  const inappropriateUsernamePattern = /\b(?:admin|root|support|staff|moderator|god|sex|fuck|shit|bitch|cunt|pussy|dick|asshole)\b/i;
  const sanitizeUsername = (value: string) => value.trim().toLowerCase().replace(/^@+/, '');
  const isValidUsername = (value: string) => usernameValidationPattern.test(value) && !inappropriateUsernamePattern.test(value);
  const sessionOptions = ['May/Jun', 'Jan', 'Oct/Nov', 'Feb/Mar'];
  const availableLevels = getAvailableLevels();
  const availableBoards = modalLevel ? getAvailableBoardsForLevel(modalLevel) : [];
  const availableSubjects = modalLevel && selectedBoards.length > 0
    ? selectedBoards.flatMap((board) =>
      getAvailableSubjectsForLevelAndBoard(modalLevel, board).map((subject) => ({
        subject,
        board,
      }))
    )
    : [];

  const [checkingSession, setCheckingSession] = useState(true);
  const onboardingBootstrapped = useRef(false);
  const checkedAuthUserId = useRef<string | null>(null);

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  useEffect(() => {
    const oauthError = sessionStorage.getItem('oauth_error');
    if (!oauthError) return;

    sessionStorage.removeItem('oauth_error');
    setError(oauthError);
  }, []);

  // Check if user just logged in and needs onboarding
  useEffect(() => {
    const checkProfileCompletion = async () => {
      if (authLoading) return;

      if (!authUser) {
        checkedAuthUserId.current = null;
        onboardingBootstrapped.current = false;
        setCheckingSession(false);
        return;
      }

      if (checkedAuthUserId.current === authUser.id) {
        setCheckingSession(false);
        return;
      }

      const profileReady = await ensureProfile(authUser);
      if (!profileReady) {
        setError('Unable to set up your profile. Please refresh and try again.');
        setCheckingSession(false);
        return;
      }

      const profile = await fetchProfile(authUser.id);
      checkedAuthUserId.current = authUser.id;

      const needsProfileUpdate = Boolean(
        profile &&
          (profile.profile_complete || profile.username) &&
          getProfileUpdateIssues(profile).length > 0,
      );

      if (needsProfileUpdate) {
        navigate('/dashboard/profile', { replace: true });
        return;
      }

      if (profile?.username && profile?.profile_complete) {
        navigate('/dashboard', { replace: true });
        return;
      }

      if (!onboardingBootstrapped.current) {
        onboardingBootstrapped.current = true;
        setShowOnboarding(true);

        if (!profile?.username) {
          setDisplayName(
            profile?.name || authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || ''
          );
          setSetupStep('username');
        } else {
          setModalLevel(profile.study_level);
          setSelectedBoards((profile.boards ?? []) as BoardKey[]);
          setSelectedSession(profile.exam_session);
          setAuthUsername(profile.username);
          setDisplayName(profile.name || '');
          setSetupStep(profile.study_level ? 'preferences' : 'username');
        }
      }

      setCheckingSession(false);
    };

    checkProfileCompletion();
  }, [authUser, authLoading, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setSuccess('');

    const normalizedEmail = email.trim().toLowerCase();

    if (!emailPattern.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      setLoading(false);
      return;
    }

    try {
      if (isCreatingAccount) {
        const { error, data } = await signUp(normalizedEmail, password);
        if (error) {
          setError(error);
        } else if (data?.user?.identities?.length === 0) {
          // Supabase returns a fake success if the email already exists.
          setError('An account with this email already exists. Try signing in.');
          setLoading(false);
          return;
        } else if (data?.session) {
          setSuccess('Account created successfully!');
          // useEffect will redirect to onboarding
        } else {
          setSuccess('');
          setShowOtpInput(true);
        }
      } else {
        const { error } = await signIn(normalizedEmail, password);
        if (error) {
          if (error.toLowerCase().includes('email not confirmed')) {
            setError('Please verify your email first. Enter the code we sent you, or request a new one.');
            setShowOtpInput(true);
          } else {
            setError(error);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    }

    setLoading(false);
  };

  const handleVerifyToken = async (token: string) => {
    setLoading(true);
    setError('');

    try {
      const { error } = await verifyOtp(email.trim().toLowerCase(), token);

      if (error) {
        setError(error || 'Invalid verification code. Please check your email and try again.');
        setLoading(false);
        return;
      }

      setShowOtpInput(false);
      setIsCreatingAccount(false);
      setVerificationToken('');
      setSuccess('Email verified successfully! Setting up your account...');
    } catch (err) {
      setError('An unexpected error occurred. Please try again.');
    }

    setLoading(false);
  };

  const handleUsernameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthUsernameError('');
    setAuthDisplayNameError('');

    const usernameValue = sanitizeUsername(authUsername);
    const nameValue = displayName.trim();

    if (!usernameValue) {
      setAuthUsernameError('Choose a username to continue.');
      return;
    }

    if (!isValidUsername(usernameValue)) {
      setAuthUsernameError('Usernames must be 3-30 characters and may include letters, numbers, dots, dashes, and underscores.');
      return;
    }

    if (!isValidDisplayName(nameValue)) {
      setAuthDisplayNameError('Display name must be more than 3 characters and cannot contain inappropriate words.');
      return;
    }

    if (!authUser) {
      setAuthUsernameError('Sign in before continuing.');
      return;
    }

    const profileReady = await ensureProfile(authUser);
    if (!profileReady) {
      setAuthUsernameError('Unable to set up your profile. Please refresh and try again.');
      return;
    }

    const available = await isUsernameAvailable(usernameValue, authUser.id);
    if (!available) {
      setAuthUsernameError('That username is already taken. Please choose another one.');
      return;
    }

    const { error: updateError } = await supabase
      .from('profiles')
      .update({ username: usernameValue, name: nameValue })
      .eq('id', authUser.id);

    if (updateError) {
      console.error('Failed to save profile:', updateError.message);
      setAuthUsernameError('Unable to save your profile right now. Please try again.');
      return;
    }

    setAuthUsername(usernameValue);
    setDisplayName(nameValue);
    setSetupStep('preferences');
  };

  const handleTermsContinue = () => {
    if (!acceptedTerms) return;
    setSetupStep('complete');
  };

  const handleLevelSelect = (level: string) => {
    setModalLevel(level);
    setSelectedBoards([]);
    setSelectedSession(null);
    setSelectedSubjects([]);
  };

  const handleToggleBoard = (board: BoardKey) => {
    setSelectedBoards((prev) =>
      prev.includes(board) ? prev.filter((item) => item !== board) : [...prev, board]
    );
    setSelectedSubjects([]);
  };

  const handleSubjectToggle = (subject: string, board: BoardKey) => {
    setSelectedSubjects((prev) => {
      const exists = prev.some((s) => s.subject === subject && s.board === board);
      return exists
        ? prev.filter((s) => !(s.subject === subject && s.board === board))
        : [...prev, { subject, board }];
    });
  };

  const handleCompleteOnboarding = async () => {
    if (!selectedSession || !authUser || !modalLevel || selectedSubjects.length === 0) return;

    setLoading(true);
    setError('');

    try {
      const profileReady = await ensureProfile(authUser);
      if (!profileReady) {
        setError('Unable to set up your profile. Please refresh and try again.');
        setLoading(false);
        return;
      }

      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          study_level: modalLevel,
          boards: selectedBoards,
          exam_session: selectedSession,
          profile_complete: true,
          onboarding_skipped: false,
        })
        .eq('id', authUser.id);

      if (updateError) {
        console.error('Failed to update profile:', updateError.message);
        setError('Unable to save your profile. Please try again.');
        setLoading(false);
        return;
      }

      const localSubjects = selectedSubjects.map((item) => ({
        subject: item.subject,
        level: modalLevel,
        board: item.board,
      }));

      if (localSubjects.length > 0) {
        const { error: subjectsError } = await saveFavoriteSubjectsForUser(authUser.id, localSubjects);

        if (subjectsError) {
          console.error('Failed to save favorite subjects:', subjectsError);
          setError('Profile saved, but subjects could not be saved. You can add them from your dashboard.');
        } else {
          saveFavoriteSubjects(localSubjects);
        }
      }

      setSetupStep('complete');

      setTimeout(() => {
        navigate('/dashboard', { replace: true });
      }, 1500);
    } catch (err) {
      console.error('Onboarding completion error:', err);
      setError('Something went wrong while finishing setup. Please try again.');
    }

    setLoading(false);
  };

  if (authLoading || checkingSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-center">
          <Loader2 className="w-16 h-16 text-primary-500 animate-spin mx-auto mb-4" />
          <p className="text-gray-600 dark:text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  const renderAuthForm = () => (
    <Card
      variant="elevated"
      padding="lg"
      className="mx-auto w-full max-w-lg overflow-hidden rounded-3xl border border-white/80 bg-white/95 p-6 shadow-2xl shadow-slate-900/10 ring-1 ring-slate-900/5 backdrop-blur-xl dark:border-slate-700 dark:bg-slate-900/95 dark:shadow-black/30 dark:ring-white/5 sm:p-8"
    >
      <CardHeader className="mb-7 text-center">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-700 dark:text-blue-300">
          {showForgotPassword ? 'Password recovery' : showOtpInput ? 'Verify your email' : 'Learnmates account'}
        </p>
        <CardTitle className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">
          {showForgotPassword
            ? 'Reset your password'
            : showOtpInput
              ? 'Check your email'
              : isCreatingAccount
                ? 'Create your account'
                : 'Welcome back'}
        </CardTitle>
        <CardDescription className="mx-auto mt-3 max-w-sm text-sm leading-relaxed">
          {showForgotPassword
            ? "Enter your email and we'll send you a secure link to reset your password."
            : showOtpInput
              ? <>Enter the 8-digit code sent to <span className="font-medium text-slate-700 dark:text-slate-200">{email.trim()}</span>.</>
              : isCreatingAccount
                ? 'Create an account to save your progress and make your study space your own.'
                : 'Sign in to pick up where you left off with your subjects, saved questions, and study progress.'}
        </CardDescription>
      </CardHeader>

      <CardContent>
        {showOtpInput ? (
          <VerificationForm
            verificationToken={verificationToken}
            setVerificationToken={setVerificationToken}
            error={error}
            success={success}
            loading={loading}
            handleVerifyToken={handleVerifyToken}
            onBack={() => {
              setShowOtpInput(false);
              setError('');
              setSuccess('');
              setVerificationToken('');
            }}
            onResend={async () => {
              setLoading(true);
              setError('');
              const { error } = await supabase.auth.resend({
                type: 'signup',
                email: email.trim().toLowerCase(),
              });
              if (error) {
                setError(error.message || 'Failed to resend code. Please try again.');
              } else {
                setSuccess('A fresh code has been sent.');
              }
              setLoading(false);
            }}
          />
        ) : (
          <LoginForm
            email={email}
            setEmail={setEmail}
            password={password}
            setPassword={setPassword}
            error={error}
            success={success}
            loading={loading}
            isCreatingAccount={isCreatingAccount}
            showForgotPassword={showForgotPassword}
            setShowForgotPassword={setShowForgotPassword}
            handleSubmit={handleSubmit}
            signInWithGoogle={signInWithGoogle}
            onToggleAuth={() => {
              setIsCreatingAccount(!isCreatingAccount);
              setShowForgotPassword(false);
              setError('');
              setSuccess('');
              setShowOtpInput(false);
              setVerificationToken('');
            }}
          />
        )}
      </CardContent>
    </Card>
  );

  const steps = [
    { id: 'username', label: 'Username', icon: <User className="h-4 w-4" /> },
    { id: 'preferences', label: 'Preferences', icon: <Settings className="h-4 w-4" /> },
    { id: 'terms', label: 'Terms', icon: <FileText className="h-4 w-4" /> },
    { id: 'complete', label: 'Complete', icon: <Check className="h-4 w-4" /> },
  ];

  const currentStepIndex = steps.findIndex(s => s.id === setupStep);
  const completedSteps = new Set<string>();

  return (
    <div className="relative isolate min-h-[75vh] bg-slate-50 dark:bg-slate-950">
      <AnimatePresence mode="wait">
        {!showOnboarding ? (
          <motion.div
            key="login-form"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="relative z-10 flex min-h-[75vh] items-center justify-center px-4 py-12 sm:px-6"
          >
            {renderAuthForm()}
          </motion.div>
        ) : (
          <motion.div
            key="onboarding-form"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="flex min-h-[75vh] flex-col"
          >
            <header className="w-full border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
                <div className="mb-6 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-700 dark:text-blue-300">
                      Learnmates account
                    </p>
                    <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                      Set up your profile
                    </h1>
                  </div>
                  <span className="shrink-0 rounded-full bg-blue-50 px-3 py-1 text-sm font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                    Step {currentStepIndex + 1} of {steps.length}
                  </span>
                </div>
                <nav aria-label="Onboarding progress">
                  <ol className="flex items-start">
                    {steps.map((step, index) => (
                      <motion.li
                        key={step.id}
                        aria-current={index === currentStepIndex ? 'step' : undefined}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.06 }}
                        className="relative flex flex-1 flex-col items-center"
                      >
                        {index < steps.length - 1 && (
                          <span
                            aria-hidden="true"
                            className={`absolute left-1/2 top-4 h-0.5 w-full sm:top-5 ${
                              index < currentStepIndex
                                ? 'bg-blue-600'
                                : 'bg-slate-200 dark:bg-slate-700'
                            }`}
                          />
                        )}
                        <span
                          className={`relative z-10 grid h-8 w-8 place-items-center rounded-full transition-colors sm:h-10 sm:w-10 ${
                            index < currentStepIndex
                              ? 'bg-blue-700 text-white'
                              : index === currentStepIndex
                                ? 'border-2 border-blue-600 bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-300'
                                : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                          }`}
                        >
                          {index < currentStepIndex ? <Check className="h-4 w-4" /> : step.icon}
                        </span>
                        <span
                          className={`mt-2 text-center text-[10px] font-medium sm:text-xs ${
                            index <= currentStepIndex
                              ? 'text-slate-800 dark:text-slate-200'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {step.label}
                        </span>
                      </motion.li>
                    ))}
                  </ol>
                </nav>
              </div>
            </header>

            <main className="mx-auto flex w-full max-w-4xl flex-1 items-start px-4 py-8 sm:px-6 sm:py-10">
              <AnimatePresence mode="wait">
                <motion.div
                  key={setupStep}
                  initial={{ opacity: 0, x: 30 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -30 }}
                  transition={{ duration: 0.3 }}
                  className="w-full rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8"
                >
                  {setupStep === 'username' && (
                    <UsernameStep
                      authUsername={authUsername}
                      setAuthUsername={setAuthUsername}
                      displayName={displayName}
                      setDisplayName={setDisplayName}
                      authUsernameError={authUsernameError}
                      authDisplayNameError={authDisplayNameError}
                      handleSubmit={handleUsernameSubmit}
                      loading={loading}
                    />
                  )}

                  {setupStep === 'preferences' && (
                    <PreferencesStep
                      availableLevels={availableLevels}
                      modalLevel={modalLevel}
                      setModalLevel={setModalLevel}
                      availableBoards={availableBoards}
                      selectedBoards={selectedBoards}
                      setSelectedBoards={setSelectedBoards}
                      availableSubjects={availableSubjects}
                      selectedSubjects={selectedSubjects}
                      setSelectedSubjects={setSelectedSubjects}
                      sessionOptions={sessionOptions}
                      selectedSession={selectedSession}
                      setSelectedSession={setSelectedSession}
                      onBack={() => setSetupStep('username')}
                      onContinue={() => setSetupStep('terms')}
                      loading={loading}
                      canContinue={modalLevel && selectedBoards.length > 0 && selectedSubjects.length > 0 && selectedSession}
                    />
                  )}

                  {setupStep === 'terms' && (
                    <TermsStep
                      acceptedTerms={acceptedTerms}
                      setAcceptedTerms={setAcceptedTerms}
                      onContinue={handleCompleteOnboarding}
                      onBack={() => setSetupStep('preferences')}
                      loading={loading}
                    />
                  )}

                  {setupStep === 'complete' && (
                    <CompleteStep onFinish={handleCompleteOnboarding} />
                  )}
                </motion.div>
              </AnimatePresence>
            </main>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Step Components

function UsernameStep({
  authUsername,
  setAuthUsername,
  displayName,
  setDisplayName,
  authUsernameError,
  authDisplayNameError,
  handleSubmit,
  loading,
}: {
  authUsername: string;
  setAuthUsername: (v: string) => void;
  displayName: string;
  setDisplayName: (v: string) => void;
  authUsernameError: string;
  authDisplayNameError: string;
  handleSubmit: (e: React.FormEvent) => void;
  loading: boolean;
}) {
  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-md space-y-5">
      <div className="mb-7 text-center">
        <h2 className="mb-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Choose your username
        </h2>
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Add a username and display name. You can change your username once every two weeks.
        </p>
      </div>

      <Input
        label="Username"
        value={authUsername}
        onChange={(e) => setAuthUsername(e.target.value)}
        placeholder="yourname"
        required
        autoFocus
        leftIcon={<span className="text-neutral-500 dark:text-neutral-400 font-semibold">@</span>}
        error={authUsernameError}
      />
      <Input
        label="Display name"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        placeholder="How should we call you?"
        required
        error={authDisplayNameError}
      />
      <Button
        type="submit"
        fullWidth
        size="lg"
        className="mt-2 bg-blue-700 text-white shadow-sm hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        loading={loading}
        rightIcon={<ArrowRight className="h-4 w-4" />}
      >
        Continue
      </Button>
    </form>
  );
}

function TermsStep({
  acceptedTerms,
  setAcceptedTerms,
  onContinue,
  onBack,
  loading,
}: {
  acceptedTerms: boolean;
  setAcceptedTerms: (v: boolean) => void;
  onContinue: () => void;
  onBack: () => void;
  loading: boolean;
}) {
  return (
    <div className="mx-auto max-w-md space-y-6">
      <div className="mb-5 text-center">
        <h2 className="mb-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Review the terms
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Accept to finish setting up your account.
        </p>
      </div>

      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 transition-colors hover:border-blue-300 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:border-blue-700">
        <input
          type="checkbox"
          checked={acceptedTerms}
          onChange={(e) => setAcceptedTerms(e.target.checked)}
          className="mt-1 h-5 w-5 shrink-0 rounded border-slate-300 accent-blue-600 focus:ring-blue-500"
        />
        <div className="flex-1 text-left">
          <p className="font-medium text-slate-900 dark:text-slate-100">
            I agree to the <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-800 dark:text-blue-300 dark:decoration-blue-700 dark:hover:text-blue-200">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-800 dark:text-blue-300 dark:decoration-blue-700 dark:hover:text-blue-200">Privacy Policy</a>
          </p>
          <p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            I understand how Learnmates works, my responsibilities as a user, and what data is collected and how it&apos;s used to improve my learning experience.
          </p>
        </div>
      </label>

      <div className="flex gap-3 pt-2">
        <Button variant="secondary" fullWidth size="lg" onClick={onBack} leftIcon={<ArrowLeft className="h-4 w-4" />}>
          Back
        </Button>
        <Button
          variant="primary"
          fullWidth
          size="lg"
          onClick={onContinue}
          disabled={!acceptedTerms}
          loading={loading}
          className="bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          Finish setup
        </Button>
      </div>
    </div>
  );
}

function PreferencesStep({
  availableLevels,
  modalLevel,
  setModalLevel,
  availableBoards,
  selectedBoards,
  setSelectedBoards,
  availableSubjects,
  selectedSubjects,
  setSelectedSubjects,
  sessionOptions,
  selectedSession,
  setSelectedSession,
  onBack,
  onContinue,
  loading,
  canContinue,
}: {
  availableLevels: string[];
  modalLevel: string | null;
  setModalLevel: (v: string | null) => void;
  availableBoards: { id: BoardKey; name: string }[];
  selectedBoards: BoardKey[];
  setSelectedBoards: (v: BoardKey[] | ((prev: BoardKey[]) => BoardKey[])) => void;
  availableSubjects: { subject: string; board: BoardKey }[];
  selectedSubjects: { subject: string; board: BoardKey }[];
  setSelectedSubjects: (v: { subject: string; board: BoardKey }[] | ((prev: { subject: string; board: BoardKey }[]) => { subject: string; board: BoardKey }[])) => void;
  sessionOptions: string[];
  selectedSession: string | null;
  setSelectedSession: (v: string | null) => void;
  onBack: () => void;
  onContinue: () => void;
  loading: boolean;
  canContinue: boolean;
}) {
  const [activeTab, setActiveTab] = useState<'level' | 'boards' | 'subjects' | 'session'>('level');

  const handleLevelSelect = (level: string) => {
    setModalLevel(level);
    setSelectedBoards([]);
    setSelectedSession(null);
    setSelectedSubjects([]);
    setActiveTab('boards');
  };

  const handleToggleBoard = (board: BoardKey) => {
    setSelectedBoards((prev) =>
      prev.includes(board) ? prev.filter((item) => item !== board) : [...prev, board]
    );
    setSelectedSubjects([]);
  };

  const handleSubjectToggle = (subject: string, board: BoardKey) => {
    setSelectedSubjects((prev) => {
      const exists = prev.some((s) => s.subject === subject && s.board === board);
      return exists
        ? prev.filter((s) => !(s.subject === subject && s.board === board))
        : [...prev, { subject, board }];
    });
  };

  return (
    <div className="max-w-4xl mx-auto">
      {/* Tab Navigation */}
      <div className="mb-5 flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800">
        {[
          { id: 'level', label: 'Level', disabled: false },
          { id: 'boards', label: 'Boards', disabled: !modalLevel },
          { id: 'subjects', label: 'Subjects', disabled: !modalLevel || selectedBoards.length === 0 },
          { id: 'session', label: 'Session', disabled: !modalLevel || selectedBoards.length === 0 || selectedSubjects.length === 0 },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => !tab.disabled && setActiveTab(tab.id as typeof activeTab)}
            disabled={tab.disabled}
            aria-pressed={activeTab === tab.id}
            className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${activeTab === tab.id
              ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-700 dark:text-blue-300'
              : tab.disabled
                ? 'cursor-not-allowed text-slate-400 dark:text-slate-600'
                : 'text-slate-600 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700/70 dark:hover:text-white'
              }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-950/60 sm:p-6">
        {activeTab === 'level' && (
          <LevelSelection availableLevels={availableLevels} onSelect={handleLevelSelect} modalLevel={modalLevel} />
        )}

        {activeTab === 'boards' && (
          <BoardSelection
            availableBoards={availableBoards}
            selectedBoards={selectedBoards}
            onToggle={handleToggleBoard}
            modalLevel={modalLevel}
          />
        )}

        {activeTab === 'subjects' && (
          <SubjectSelection
            availableSubjects={availableSubjects}
            selectedSubjects={selectedSubjects}
            onToggle={handleSubjectToggle}
          />
        )}

        {activeTab === 'session' && (
          <SessionSelection
            sessionOptions={sessionOptions}
            selectedBoards={selectedBoards}
            selectedSession={selectedSession}
            onSelect={setSelectedSession}
          />
        )}
      </div>

      {/* Bottom Navigation */}
      <div className="mt-5 flex gap-3">
        <Button variant="secondary" fullWidth size="lg" onClick={onBack} leftIcon={<ArrowLeft className="h-4 w-4" />}>
          Back
        </Button>
        {activeTab === 'session' ? (
          <Button
            variant="primary"
            fullWidth
            size="lg"
            onClick={onContinue}
            disabled={!canContinue || loading}
            loading={loading}
            className="bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            Complete Setup
          </Button>
        ) : (
          <Button
            variant="primary"
            fullWidth
            size="lg"
            onClick={() => {
              const tabs = ['level', 'boards', 'subjects', 'session'];
              const currentIndex = tabs.indexOf(activeTab);
              if (currentIndex < tabs.length - 1) {
                const nextTab = tabs[currentIndex + 1];
                setActiveTab(nextTab as typeof activeTab);
              }
            }}
            disabled={
              (activeTab === 'level' && !modalLevel) ||
              (activeTab === 'boards' && selectedBoards.length === 0) ||
              (activeTab === 'subjects' && selectedSubjects.length === 0)
            }
            className="bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            Continue
          </Button>
        )}
      </div>
    </div>
  );
}

function BoardSelection({ availableBoards, selectedBoards, onToggle, modalLevel }: { availableBoards: { id: BoardKey; name: string }[]; selectedBoards: BoardKey[]; onToggle: (board: BoardKey) => void; modalLevel: string | null }) {
  return (
    <div className="space-y-4">
      <div className="text-center mb-4">
        <h3 className="text-xl font-semibold text-neutral-900 dark:text-neutral-50 mb-1">Choose your exam board(s)</h3>
        <p className="text-neutral-600 dark:text-neutral-400">Select one or more for {modalLevel}</p>
      </div>
      <div className="space-y-3">
        {availableBoards.map((board) => {
          const isSelected = selectedBoards.includes(board.id);
          return (
            <button
              key={board.id}
              onClick={() => onToggle(board.id)}
              aria-pressed={isSelected}
              className={`flex w-full items-center justify-between rounded-xl border-2 p-4 text-left transition-colors ${isSelected
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40'
                : 'border-slate-200 hover:border-blue-300 dark:border-slate-700 dark:hover:border-blue-700'
                }`}
            >
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${BOARD_COLORS[board.id] || 'bg-blue-500'}`}>
                  {boardLogos[board.id]()}
                </div>
                <span className="font-medium text-neutral-900 dark:text-neutral-50">{board.name}</span>
              </div>
              {isSelected && <CheckCircle className="w-6 h-6 text-primary-500" />}
            </button>
          );
        })}
      </div>
      {selectedBoards.length === 0 && (
        <p className="text-center text-sm text-neutral-500 dark:text-neutral-400 py-4">
          Select at least one board to continue
        </p>
      )}
    </div>
  );
}


function LevelSelection({ availableLevels, onSelect, modalLevel }: { availableLevels: string[]; onSelect: (level: string) => void; modalLevel: string | null }) {
  return (
    <div className="space-y-4">
      <div className="text-center mb-4">
        <h3 className="text-xl font-semibold text-neutral-900 dark:text-neutral-50 mb-1">What level are you studying?</h3>
        <p className="text-neutral-600 dark:text-neutral-400">This helps us personalize your content</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {availableLevels.map((level) => (
          <button
            key={level}
            onClick={() => onSelect(level)}
            aria-pressed={modalLevel === level}
          className={`rounded-xl border-2 p-4 text-left transition-colors ${modalLevel === level
            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40'
            : 'border-slate-200 hover:border-blue-300 dark:border-slate-700 dark:hover:border-blue-700'
              }`}
          >
          <div className="flex items-center gap-3">
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${modalLevel === level ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}>
              {modalLevel === level && <Check className="h-3 w-3" />}
            </span>
            <span className="font-medium text-slate-900 dark:text-slate-100">{level}</span>
              </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function SubjectSelection({ availableSubjects, selectedSubjects, onToggle }: { availableSubjects: { subject: string; board: BoardKey }[]; selectedSubjects: { subject: string; board: BoardKey }[]; onToggle: (subject: string, board: BoardKey) => void }) {
  // Group subjects by board
  const subjectsByBoard = availableSubjects.reduce((acc, item) => {
    if (!acc[item.board]) {
      acc[item.board] = [];
    }
    acc[item.board].push(item);
    return acc;
  }, {} as Record<BoardKey, { subject: string; board: BoardKey }[]>);

  const boardOrder: BoardKey[] = ['cambridge', 'edexcel', 'aqa', 'ocr'];
  const iconBgColor = 'dark:bg-gray-700 bg-gray-200';

  return (
    <div className="space-y-4">
      <div className="text-center mb-4">
        <h3 className="text-xl font-semibold text-neutral-900 dark:text-neutral-50 mb-1">Select your subjects</h3>
        <p className="text-neutral-600 dark:text-neutral-400">Pick the subjects you want to study</p>
      </div>
      <div className="max-h-[500px] overflow-y-auto space-y-6">
        {boardOrder.map((board) => {
          const boardSubjects = subjectsByBoard[board];
          if (!boardSubjects || boardSubjects.length === 0) return null;

          const boardName = board.charAt(0).toUpperCase() + board.slice(1);
          return (
            <div key={board} className="space-y-3">
              <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300">
                <span className="h-2 w-2 rounded-full bg-blue-600" />
                {boardName} Board
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {boardSubjects.map((item) => {
                  const isSelected = selectedSubjects.some(
                    (s) => s.subject === item.subject && s.board === item.board
                  );
                  const IconComponent = SUBJECT_ICONS[item.subject];
                  return (
                    <button
                      key={`${item.board}-${item.subject}`}
                      onClick={() => onToggle(item.subject, item.board)}
                      aria-pressed={isSelected}
                      className={`flex h-full min-h-[68px] items-center gap-3 rounded-xl border-2 px-3 py-3 text-left transition-colors ${isSelected
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40'
                        : 'border-slate-200 hover:border-blue-300 dark:border-slate-700 dark:hover:border-blue-700'
                        }`}
                    >
                      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${iconBgColor} text-slate-700 dark:text-slate-100`}>
                        {IconComponent}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium text-slate-900 dark:text-slate-100">
                        {item.subject}
                      </span>
                      {isSelected && <CheckCircle className="ml-auto h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {selectedSubjects.length === 0 && (
        <p className="text-center text-sm text-neutral-500 dark:text-neutral-400 py-4">
          Select at least one subject to continue
        </p>
      )}
    </div>
  );
}

function SessionSelection({ sessionOptions, selectedBoards, selectedSession, onSelect }: { sessionOptions: string[]; selectedBoards: BoardKey[]; selectedSession: string | null; onSelect: (session: string) => void }) {
  const filteredSessions = sessionOptions.filter((session) =>
    (session === 'Jan' && selectedBoards.includes('edexcel')) ||
    (session === 'Feb/Mar' && selectedBoards.includes('cambridge')) ||
    session === 'May/Jun' ||
    session === 'Oct/Nov'
  );

  return (
    <div className="space-y-4">
      <div className="text-center mb-4">
        <h3 className="mb-1 text-xl font-semibold text-slate-900 dark:text-slate-100">Choose your exam session</h3>
        <p className="text-slate-600 dark:text-slate-400">When are you taking your exams?</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {filteredSessions.map((session) => (
          <button
            key={session}
            onClick={() => onSelect(session)}
            aria-pressed={selectedSession === session}
            className={`rounded-xl border-2 p-4 text-center font-medium transition-colors ${selectedSession === session
              ? 'border-blue-600 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-200'
              : 'border-slate-200 text-slate-900 hover:border-blue-300 dark:border-slate-700 dark:text-slate-100 dark:hover:border-blue-700'
              }`}
          >
            {session}
          </button>
        ))}
      </div>
    </div>
  );
}

function CompleteStep({ onFinish }: { onFinish: () => void }) {
  return (
    <motion.div
      initial={{ scale: 0.9, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 200, damping: 15 }}
      className="mx-auto max-w-md py-8 text-center sm:py-12"
    >
      <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-2xl bg-blue-700 text-white dark:bg-blue-600">
        <CheckCircle className="h-8 w-8" />
      </div>
      <h2 className="mb-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">All set!</h2>
      <p className="mb-6 text-slate-600 dark:text-slate-400">
        Your account is ready.
      </p>
      <Button
        variant="primary"
        size="lg"
        onClick={onFinish}
        className="mt-2 w-full max-w-xs bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
      >
        Finish
      </Button>
    </motion.div>
  );
}

// Auth Forms

interface VerificationFormProps {
  verificationToken: string;
  setVerificationToken: (value: string) => void;
  error: string;
  success: string;
  loading: boolean;
  handleVerifyToken: (token: string) => Promise<void>;
  onBack: () => void;
  onResend: () => void;
}

function VerificationForm({
  verificationToken,
  setVerificationToken,
  error,
  success,
  loading,
  handleVerifyToken,
  onBack,
  onResend,
}: VerificationFormProps) {
  const [digits, setDigits] = useState(() =>
    Array.from({ length: 8 }, (_, index) => verificationToken[index] ?? '')
  );
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const commitDigits = (nextDigits: string[]) => {
    const code = nextDigits.join('');
    setDigits(nextDigits);
    setVerificationToken(code);

    if (nextDigits.every((digit) => digit.length === 1)) {
      inputRefs.current[7]?.blur();
      void handleVerifyToken(code);
    }
  };

  const fillFrom = (index: number, value: string) => {
    const enteredDigits = value.replace(/\D/g, '').slice(0, 8 - index).split('');
    if (!enteredDigits.length) {
      const nextDigits = [...digits];
      nextDigits[index] = '';
      setDigits(nextDigits);
      setVerificationToken(nextDigits.join(''));
      return;
    }

    const nextDigits = [...digits];
    enteredDigits.forEach((digit, offset) => {
      nextDigits[index + offset] = digit;
    });

    const nextIndex = index + enteredDigits.length;
    if (nextIndex < 8 && !nextDigits[nextIndex]) {
      inputRefs.current[nextIndex]?.focus();
    }
    commitDigits(nextDigits);
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!loading && verificationToken.length === 8) {
          void handleVerifyToken(verificationToken);
        }
      }}
      className="space-y-5"
    >
      <fieldset disabled={loading} className="min-w-0">
        <legend className="mb-3 text-sm font-medium text-slate-700 dark:text-slate-300">
          Verification code
        </legend>
        <div className="grid grid-cols-8 gap-1 sm:gap-2" role="group" aria-label="8-digit verification code">
          {digits.map((digit, index) => (
            <input
              key={index}
              ref={(element) => {
                inputRefs.current[index] = element;
              }}
              type="text"
              inputMode="numeric"
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              aria-label={`Digit ${index + 1} of 8`}
              value={digit}
              maxLength={8}
              autoFocus={index === 0}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => fillFrom(index, event.currentTarget.value)}
              onPaste={(event) => {
                event.preventDefault();
                fillFrom(index, event.clipboardData.getData('text'));
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' && index > 0) {
                  event.preventDefault();
                  inputRefs.current[index - 1]?.focus();
                } else if (event.key === 'ArrowRight' && index < 7) {
                  event.preventDefault();
                  inputRefs.current[index + 1]?.focus();
                } else if (event.key === 'Backspace' && !digit && index > 0) {
                  event.preventDefault();
                  inputRefs.current[index - 1]?.focus();
                }
              }}
              className="h-12 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-0 text-center text-lg font-bold tabular-nums text-slate-900 shadow-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15 disabled:opacity-70 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-blue-400"
              required
            />
          ))}
        </div>
      </fieldset>

      {loading && (
        <p role="status" className="flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Working…
        </p>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-danger-300 bg-danger-50 px-4 py-3 text-sm dark:border-danger-700 dark:bg-danger-900/20">
          <p className="text-danger-600 dark:text-danger-300">{error}</p>
        </div>
      )}

      {success && (
        <div role="status" className="rounded-xl border border-success-300 bg-success-50 px-4 py-3 text-sm dark:border-success-700 dark:bg-success-900/20">
          <p className="text-success-700 dark:text-success-300">{success}</p>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-700">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onResend} loading={loading}>
          Resend code
        </Button>
      </div>
    </form>
  );
}

interface LoginFormProps {
  email: string;
  setEmail: (value: string) => void;
  password: string;
  setPassword: (value: string) => void;
  error: string;
  success: string;
  loading: boolean;
  isCreatingAccount: boolean;
  showForgotPassword: boolean;
  setShowForgotPassword: (value: boolean) => void;
  handleSubmit: (e: FormEvent) => void;
  signInWithGoogle: () => void;
  onToggleAuth: () => void;
}

function LoginForm({
  email,
  setEmail,
  password,
  setPassword,
  error,
  success,
  loading,
  isCreatingAccount,
  showForgotPassword,
  setShowForgotPassword,
  handleSubmit,
  signInWithGoogle,
  onToggleAuth,
}: LoginFormProps) {
  const { resetPassword } = useAuth();
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const handleForgotPassword = async (e: FormEvent) => {
    e.preventDefault();
    setForgotLoading(true);
    setForgotError('');
    setForgotSuccess('');

    if (!forgotEmail.trim()) {
      setForgotError('Enter your email address.');
      setForgotLoading(false);
      return;
    }

    const { error: resetError } = await resetPassword(forgotEmail.trim().toLowerCase());
    if (resetError) {
      setForgotError(resetError);
    } else {
      setForgotSuccess('Password reset email sent! Check your inbox.');
      setForgotEmail('');
      setTimeout(() => setShowForgotPassword(false), 3000);
    }
    setForgotLoading(false);
  };

  if (showForgotPassword) {
    return (
      <div>
        <form onSubmit={handleForgotPassword} className="space-y-5">
          <Input
            label="Email address"
            type="email"
            value={forgotEmail}
            onChange={(e) => setForgotEmail(e.target.value)}
            leftIcon={<Mail className="h-4 w-4 text-slate-400" />}
            autoComplete="email"
            required
            autoFocus
          />

          {forgotError && (
            <div role="alert" className="rounded-xl border border-danger-300 bg-danger-50 px-4 py-3 text-sm dark:border-danger-700 dark:bg-danger-900/20">
              <p className="text-danger-600 dark:text-danger-300">{forgotError}</p>
            </div>
          )}

          {forgotSuccess && (
            <div role="status" className="rounded-xl border border-success-300 bg-success-50 px-4 py-3 text-sm dark:border-success-700 dark:bg-success-900/20">
              <p className="text-success-700 dark:text-success-300">{forgotSuccess}</p>
            </div>
          )}

          <Button
            type="submit"
            fullWidth
            size="lg"
            loading={forgotLoading}
            rightIcon={<ArrowRight className="h-4 w-4" />}
            className="bg-blue-700 text-white shadow-md shadow-blue-900/15 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            Send reset link
          </Button>

          <button
            type="button"
            className="flex w-full items-center justify-center gap-2 rounded-lg py-2 text-sm font-semibold text-slate-600 transition hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-300 dark:hover:text-blue-300"
            onClick={() => {
              setShowForgotPassword(false);
              setForgotError('');
              setForgotSuccess('');
              setForgotEmail('');
            }}
          >
            <ArrowLeft className="h-4 w-4" />
            Back to sign in
          </button>
        </form>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="space-y-5">
        <Input
          label="Email address"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          leftIcon={<Mail className="h-4 w-4 text-slate-400" />}
          autoComplete="email"
          required
        />
        <Input
          label="Password"
          type={showPassword ? 'text' : 'password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          leftIcon={<LockKeyhole className="h-4 w-4 text-slate-400" />}
          rightAction={
            <button
              type="button"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className="rounded-md p-1 text-slate-400 transition hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-500 dark:hover:text-blue-300"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          }
          autoComplete={isCreatingAccount ? 'new-password' : 'current-password'}
          required
        />

        {error && (
          <div className="rounded-xl border border-danger-300 dark:border-danger-700 px-4 py-3 text-sm bg-danger-50 dark:bg-danger-900/20">
            <p className="text-danger-600 dark:text-danger-300">{error}</p>
          </div>
        )}

        {success && !isCreatingAccount && (
          <div className="rounded-xl border border-success-300 dark:border-success-700 px-4 py-3 text-sm bg-success-50 dark:bg-success-900/20">
            <p className="text-success-700 dark:text-success-300">{success}</p>
          </div>
        )}

        <Button
          type="submit"
          fullWidth
          size="lg"
          loading={loading}
          rightIcon={<ArrowRight className="h-4 w-4" />}
          className="bg-blue-700 text-white shadow-md shadow-blue-900/15 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          {isCreatingAccount ? 'Create account' : 'Sign in'}
        </Button>
      </div>

      <div className="my-6 flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
        <span className="text-xs font-medium text-slate-400">or continue with</span>
        <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
      </div>

      <div>
        <Button
          type="button"
          variant="secondary"
          fullWidth
          size="lg"
          onClick={signInWithGoogle}
          leftIcon={<GoogleIcon />}
          className="border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
        >
          {isCreatingAccount ? 'Continue with Google' : 'Sign in with Google'}
        </Button>
      </div>

      <div className="mt-6 flex flex-col items-center justify-between gap-3 border-t border-slate-200 pt-5 dark:border-slate-700 sm:flex-row">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {isCreatingAccount ? 'Already have an account?' : 'New to Learnmates?'}
          <button
            type="button"
            onClick={onToggleAuth}
            className="ml-1 font-semibold text-blue-700 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:text-blue-200"
          >
            {isCreatingAccount ? 'Sign in' : 'Create account'}
          </button>
        </p>
        {!isCreatingAccount && (
          <button
            type="button"
            onClick={() => {
              setForgotEmail(email);
              setForgotError('');
              setForgotSuccess('');
              setShowForgotPassword(true);
            }}
            className="rounded-md px-2 py-1 text-sm font-semibold text-blue-700 transition hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-950/50 dark:hover:text-blue-200"
          >
            Forgot password?
          </button>
        )}
      </div>
    </form>
  );
}
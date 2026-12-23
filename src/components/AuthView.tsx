import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { dataService } from '../lib/dataService';
import { runViewTransition } from '../lib/viewTransition';
import { useFormAriaSync } from '../hooks/useFormAriaSync';
import { BrandMark } from './BrandMark';
import type { Gender, StudentProfile } from '../types';

interface AuthViewProps {
  onAuthenticated: (profile: StudentProfile) => void;
  pendingJoinCode?: string | null;
  initialMode?: 'signin' | 'signup';
  currentUser?: StudentProfile | null;
  onContinueToApp?: () => void;
  onNavigateHome?: () => void;
}

export function AuthView({
  onAuthenticated,
  pendingJoinCode,
  initialMode = 'signin',
  currentUser,
  onContinueToApp,
  onNavigateHome,
}: AuthViewProps) {
  const [mode, setMode] = useState<'signup' | 'signin'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [tpNumber, setTpNumber] = useState('');
  const [gender, setGender] = useState<Gender | ''>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  const headingId = useId();
  const pwToggleWarningId = useId();
  useFormAriaSync(formRef);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const switchMode = (next: 'signin' | 'signup') => {
    if (next === mode) return;
    runViewTransition(() => {
      setMode(next);
      setError(null);
      setInfoMsg(null);
    }, 'fade');
  };

  const handleHomeClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!onNavigateHome || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    onNavigateHome();
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector<HTMLElement>(':invalid');
      firstInvalid?.focus();
      form.reportValidity();
      return;
    }

    setLoading(true);
    try {
      if (mode === 'signup') {
        if (gender !== 'male' && gender !== 'female') {
          setError('Please select your gender to continue.');
          setLoading(false);
          return;
        }
        const res = await dataService.signUpStudent({
          email,
          password,
          fullName,
          tpNumber,
          gender,
          paymentHandle: '',
        });
        if (res.needsEmailConfirmation) {
          setInfoMsg(
            'Verification email sent! Check your APU student inbox, confirm your email, then sign in.'
          );
          setMode('signin');
        } else if (res.profile) {
          onAuthenticated(res.profile);
        }
      } else {
        const profile = await dataService.signInStudent({ email, password });
        onAuthenticated(profile);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-h-[100dvh] flex flex-col relative overflow-x-clip"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      {/* Top Emerald Brand Header */}
      <div
        className="relative px-6 pt-5 pb-12 text-white overflow-hidden"
        style={{
          background: 'linear-gradient(155deg, #059669 0%, #047857 58%, #064e3b 100%)',
        }}
      >
        {/* Subtle ambient glow + dot grid */}
        <div
          className="absolute -top-16 -right-12 w-56 h-56 rounded-full blur-3xl opacity-35 pointer-events-none"
          style={{ background: 'radial-gradient(circle, #34d399, transparent 70%)' }}
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.65) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
          aria-hidden="true"
        />

        <div className="relative z-10 flex flex-col gap-6">
          {/* Top Navigation Bar */}
          <header className="flex items-center justify-between gap-3">
            <a
              href="/"
              onClick={handleHomeClick}
              className="inline-flex items-center gap-1.5 text-[13px] font-semibold no-underline fs-focus-ring rounded-full px-3 py-1.5 -ml-1 bg-white/14 text-white backdrop-blur-sm transition-colors hover:bg-white/20"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Home</span>
            </a>

            <BrandMark size="sm" variant="inverse" />
          </header>

          {/* Dynamic Title */}
          <div className="flex flex-col gap-1.5 pb-1">
            <h1
              id={headingId}
              className="text-[1.65rem] font-bold tracking-[-0.02em] leading-tight m-0 text-white"
            >
              {mode === 'signin' ? 'Welcome back' : 'Create your account'}
            </h1>
            <p className="text-[13.5px] leading-relaxed m-0 text-emerald-50/85">
              {mode === 'signin'
                ? 'Sign in with your APU student email to join live campus ride pools.'
                : 'Verify your APU student ID once to ride & split fares.'}
            </p>
          </div>
        </div>
      </div>

      {/* Curved Full-Height White Sheet */}
      <main
        className="relative z-10 -mt-6 flex-1 rounded-t-[2rem] px-6 pt-6 pb-7 flex flex-col justify-between gap-6"
        style={{
          backgroundColor: 'var(--bg-surface)',
          boxShadow: '0 -10px 30px -10px rgba(6, 78, 59, 0.16)',
        }}
      >
        <div className="flex flex-col gap-5">
          {/* Sliding Pill Segmented Control */}
          <div
            className="relative grid grid-cols-2 p-1 rounded-2xl border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
            role="tablist"
            aria-label="Authentication mode"
          >
            <div
              aria-hidden="true"
              className="absolute top-1 bottom-1 left-1 w-[calc(50%-0.25rem)] rounded-xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                boxShadow: '0 2px 8px rgba(15, 31, 24, 0.08)',
                transform: mode === 'signup' ? 'translateX(100%)' : 'translateX(0%)',
              }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signin'}
              onClick={() => switchMode('signin')}
              className="relative z-10 py-2.5 rounded-xl text-[13px] font-semibold transition-colors cursor-pointer fs-focus-ring"
              style={{
                color: mode === 'signin' ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              onClick={() => switchMode('signup')}
              className="relative z-10 py-2.5 rounded-xl text-[13px] font-semibold transition-colors cursor-pointer fs-focus-ring"
              style={{
                color: mode === 'signup' ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              Create Account
            </button>
          </div>

          {/* Already Signed-In Quick Jump */}
          {currentUser && onContinueToApp && (
            <div
              className="rounded-2xl p-3.5 border flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--brand-soft)',
                borderColor: 'color-mix(in srgb, var(--brand) 28%, transparent)',
              }}
            >
              <div className="min-w-0">
                <div
                  className="text-[11px] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--brand)' }}
                >
                  Signed in
                </div>
                <div className="text-xs font-semibold truncate">
                  {currentUser.fullName}{' '}
                  <span className="font-mono-num opacity-80">({currentUser.tpNumber})</span>
                </div>
              </div>
              <button
                type="button"
                onClick={onContinueToApp}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                Open App
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Pending QR Join Notice */}
          {pendingJoinCode && (
            <div
              className="rounded-2xl px-4 py-3 text-xs font-semibold flex items-center gap-2.5 border"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand)',
                borderColor: 'color-mix(in srgb, var(--brand) 25%, transparent)',
              }}
            >
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Sign in with your APU account to join ride{' '}
                <strong className="font-mono-num">#{pendingJoinCode}</strong>
              </span>
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-2xl p-3.5 text-xs font-semibold flex items-start gap-2.5"
              style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{infoMsg}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-2xl p-3.5 text-xs font-semibold flex items-start gap-2.5"
              style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form
            ref={formRef}
            method="post"
            aria-labelledby={headingId}
            onSubmit={handleSubmit}
            className="flex flex-col gap-4"
            noValidate
          >
            {/* APU Email */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="auth-email" className="text-[13px] font-semibold">
                APU Student Email
              </label>
              <div className="fs-input-wrap relative">
                <Mail
                  className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--text-muted)' }}
                  aria-hidden="true"
                />
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  pattern="^[^@\s]+@(mail\.apu\.edu\.my|apu\.edu\.my)$"
                  placeholder="tp074518@mail.apu.edu.my"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-describedby="auth-email-hint"
                  data-error="auth-email-error"
                  className="fs-input fs-input-with-icon"
                />
              </div>
              <div id="auth-email-error" className="fs-error-msg">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Use your official @mail.apu.edu.my or @apu.edu.my email.</span>
              </div>
              <span
                id="auth-email-hint"
                className="text-xs leading-normal"
                style={{ color: 'var(--text-muted)' }}
              >
                @mail.apu.edu.my or @apu.edu.my
              </span>
            </div>

            {mode === 'signup' && (
              <>
                {/* Full Name */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="auth-name" className="text-[13px] font-semibold">
                    Full Name
                  </label>
                  <div className="fs-input-wrap relative">
                    <User
                      className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--text-muted)' }}
                      aria-hidden="true"
                    />
                    <input
                      id="auth-name"
                      name="name"
                      type="text"
                      required
                      minLength={2}
                      autoComplete="name"
                      enterKeyHint="next"
                      placeholder="e.g. Daniel Ong"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      aria-describedby="auth-name-hint"
                      data-error="auth-name-error"
                      className="fs-input fs-input-with-icon"
                    />
                  </div>
                  <div id="auth-name-error" className="fs-error-msg">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Enter your name (at least 2 letters).</span>
                  </div>
                  <span
                    id="auth-name-hint"
                    className="text-xs leading-normal"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Displayed to co-riders in your ride lobby
                  </span>
                </div>

                {/* TP Number */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="auth-tp" className="text-[13px] font-semibold">
                    TP Student ID
                  </label>
                  <div className="fs-input-wrap relative">
                    <BadgeCheck
                      className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--text-muted)' }}
                      aria-hidden="true"
                    />
                    <input
                      id="auth-tp"
                      name="tpNumber"
                      type="text"
                      required
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      enterKeyHint="next"
                      pattern="^[Tt][Pp][0-9]{6}$"
                      placeholder="TP074518"
                      value={tpNumber}
                      onChange={(e) => setTpNumber(e.target.value.toUpperCase())}
                      aria-describedby="auth-tp-hint"
                      data-error="auth-tp-error"
                      className="fs-input fs-input-with-icon uppercase [font-variant-numeric:tabular-nums]"
                    />
                  </div>
                  <div id="auth-tp-error" className="fs-error-msg">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Use TP followed by 6 digits (e.g. TP074518).</span>
                  </div>
                  <span
                    id="auth-tp-hint"
                    className="text-xs leading-normal"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Format: TPXXXXXX
                  </span>
                </div>

                {/* Gender Dropdown */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="auth-gender" className="text-[13px] font-semibold">
                    Gender
                  </label>
                  <div className="fs-input-wrap relative">
                    <Users
                      className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--text-muted)' }}
                      aria-hidden="true"
                    />
                    <select
                      id="auth-gender"
                      name="gender"
                      required
                      value={gender}
                      onChange={(e) => setGender(e.target.value as Gender)}
                      aria-describedby="auth-gender-hint"
                      data-error="auth-gender-error"
                      className="fs-input fs-select fs-input-with-icon fs-input-with-action appearance-none cursor-pointer"
                      style={{
                        color: gender ? 'var(--text-primary)' : 'var(--text-muted)',
                      }}
                    >
                      <option value="" disabled hidden>
                        Select gender
                      </option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                    </select>
                    <ChevronDown
                      className="fs-select-fallback-chevron w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--text-muted)' }}
                      aria-hidden="true"
                    />
                  </div>
                  <div id="auth-gender-error" className="fs-error-msg">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Please select your gender.</span>
                  </div>
                  <span
                    id="auth-gender-hint"
                    className="text-xs leading-normal"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Locked after sign-up · decides eligibility for Ladies-Only rides
                  </span>
                </div>
              </>
            )}

            {/* Password */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="auth-password" className="text-[13px] font-semibold">
                Password
              </label>
              <div className="fs-input-wrap relative">
                <Lock
                  className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--text-muted)' }}
                  aria-hidden="true"
                />
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  enterKeyHint="done"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-describedby="auth-password-hint"
                  data-error="auth-password-error"
                  className="fs-input fs-input-with-icon fs-input-with-action"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-describedby={pwToggleWarningId}
                  className="w-10 h-10 rounded-xl flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer fs-focus-ring"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
                <span id={pwToggleWarningId} className="visually-hidden">
                  Warning: showing password displays it visibly on screen.
                </span>
              </div>
              <div id="auth-password-error" className="fs-error-msg">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Password must be at least 8 characters.</span>
              </div>
              <span
                id="auth-password-hint"
                className="text-xs leading-normal"
                style={{ color: 'var(--text-muted)' }}
              >
                At least 8 characters
              </span>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[52px] py-3.5 px-5 rounded-2xl text-[15px] font-semibold flex items-center justify-center gap-2 transition-transform active:scale-[0.98] cursor-pointer fs-focus-ring mt-2"
              style={{
                background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                color: '#ffffff',
                boxShadow: '0 10px 24px -6px rgba(5, 150, 105, 0.42)',
                opacity: loading ? 0.72 : 1,
              }}
            >
              <span>
                {loading
                  ? 'Verifying...'
                  : mode === 'signup'
                    ? 'Create Verified Account'
                    : 'Sign In to FairShare'}
              </span>
              {!loading && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
            </button>
          </form>
        </div>

        {/* Anchored Bottom Footer */}
        <footer className="flex flex-col items-center gap-4 pt-4">
          <div className="text-[13px] text-center" style={{ color: 'var(--text-secondary)' }}>
            {mode === 'signin' ? (
              <>
                New to FairShare?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className="font-semibold cursor-pointer bg-transparent border-0 p-0 text-[13px] underline-offset-2 hover:underline fs-focus-ring rounded"
                  style={{ color: 'var(--brand)' }}
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already verified?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="font-semibold cursor-pointer bg-transparent border-0 p-0 text-[13px] underline-offset-2 hover:underline fs-focus-ring rounded"
                  style={{ color: 'var(--brand)' }}
                >
                  Sign in
                </button>
              </>
            )}
          </div>

          <div
            className="w-full rounded-2xl px-3.5 py-2.5 flex items-center justify-center gap-2 text-xs font-medium"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
            }}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
            <span>APU student-only · Verify TP badges before boarding</span>
          </div>
        </footer>
      </main>
    </div>
  );
}

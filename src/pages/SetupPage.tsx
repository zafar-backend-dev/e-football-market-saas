import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Loader2, Moon, RefreshCw, ShieldCheck, Sun } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { ImageWithFallback } from '../components/ui.tsx';

export default function SetupPage() {
  const { setSession, theme, toggleTheme } = useAuth();
  const navigate = useNavigate();

  const [checking, setChecking] = useState(true);
  const [dbUnavailable, setDbUnavailable] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [platformName, setPlatformName] = useState('eFootball Market SaaS');
  const [mainDomain, setMainDomain] = useState('');
  const [webappDomain, setWebappDomain] = useState('');
  const [backendPublicUrl, setBackendPublicUrl] = useState('');
  const [frontendPublicUrl, setFrontendPublicUrl] = useState('');
  const [timezone, setTimezone] = useState('Asia/Tashkent');
  const [defaultLanguage, setDefaultLanguage] = useState<'uz' | 'ru' | 'en'>('uz');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkStatus = async () => {
    setChecking(true);
    setDbUnavailable(false);
    setLoadError(null);
    try {
      const res = await fetch('/api/v1/setup/status');
      const data = (await res.json()) as {
        dbAvailable?: boolean;
        setupRequired?: boolean;
        setupStatus?: string;
        error?: string;
      };
      if (!data.dbAvailable || res.status === 503) {
        setDbUnavailable(true);
        setLoadError(data.error || 'Ma’lumotlar bazasi bilan ulanish vaqtincha mavjud emas.');
        return;
      }
      if (data.setupStatus === 'COMPLETED' || data.setupRequired === false) {
        navigate('/login', { replace: true });
      }
    } catch {
      setDbUnavailable(true);
      setLoadError('Server yoki ma’lumotlar bazasi bilan bog‘lanib bo‘lmadi.');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const origin = window.location.origin;
      setBackendPublicUrl(origin);
      setFrontendPublicUrl(origin);
    }
    void checkStatus();
  }, []);

  const hasMinLen = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  const matches = password.length > 0 && password === confirmPassword;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!hasMinLen || !hasUpper || !hasLower || !hasDigit) {
      setError('Parol kamida 8 ta belgi, katta harf, kichik harf va raqamdan iborat bo‘lsin.');
      return;
    }
    if (!matches) {
      setError('Parol va tasdiqlash paroli mos kelmadi.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/setup/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          fullName: fullName.trim(),
          login: login.trim(),
          password,
          confirmPassword,
          platformName: platformName.trim(),
          mainDomain: mainDomain.trim(),
          webappDomain: webappDomain.trim(),
          backendPublicUrl: backendPublicUrl.trim(),
          frontendPublicUrl: frontendPublicUrl.trim(),
          timezone: timezone.trim(),
          defaultLanguage,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        redirectTo?: string;
        accessToken?: string;
        user?: {
          id: number;
          login: string;
          fullName: string;
          role: 'SUPER_ADMIN' | 'CLIENT_ADMIN';
          status: string;
          mustChangePassword: boolean;
          tenantId: number | null;
          redirectTo?: string;
        };
      };

      if (res.status === 409 && data.redirectTo === '/login') {
        navigate('/login', { replace: true });
        return;
      }

      if (!res.ok || !data.accessToken || !data.user) {
        setError(data.error || 'Dastlabki sozlashni yakunlab bo‘lmadi.');
        return;
      }

      await setSession(data.accessToken, data.user);
      navigate('/super-admin/settings', { replace: true });
    } catch {
      setError('Server bilan bog‘lanishda xatolik yuz berdi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-slate-950">
      {/* Architectural left panel */}
      <div className="relative hidden lg:flex lg:col-span-5 flex-col justify-between overflow-hidden bg-slate-950 p-10 text-white">
        <ImageWithFallback
          src="/src/assets/images/login_stadium_backdrop_1798723395965.jpg"
          alt="eFootball Market SaaS"
          className="absolute inset-0 h-full w-full object-cover opacity-45"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/65 to-slate-950/45" />

        <div className="relative z-10 flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-400" />
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
            eFootball Market SaaS
          </span>
        </div>

        <div className="relative z-10 space-y-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
            Birinchi martalik tizim sozlash
          </p>
          <h1 className="font-display text-3xl font-bold leading-tight">
            Database-driven konfiguratsiya bilan xavfsiz ishga tushirish.
          </h1>
          <p className="text-sm leading-relaxed text-slate-300">
            Hech qanday login, parol, bot token yoki API kalit kodga yoki <code className="font-mono text-xs text-emerald-300">.env</code> fayliga yozilmaydi. Barcha biznes va integratsiya parametrlari PostgreSQL ma’lumotlar bazasida shifrlangan holda boshqariladi.
          </p>
          <div className="border-t border-white/15 pt-5 space-y-2.5 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>Bir martalik atomik sozlash (advisory lock himoyasi)</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>Parol <code className="font-mono">scrypt</code> orqali hash qilinadi</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>Bot token va API kalitlar AES-256-GCM bilan shifrlanadi</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-400">
          PostgreSQL · Zero Hardcoded Secrets · Audit Log
        </div>
      </div>

      {/* Right setup form */}
      <div className="lg:col-span-7 flex flex-col justify-between px-6 py-8 sm:px-12 overflow-y-auto">
        <div className="flex items-center justify-between">
          <span className="font-display text-base font-bold text-slate-900 dark:text-slate-100 lg:hidden">
            eFootball Market SaaS
          </span>
          <div className="ml-auto flex items-center gap-3">
            <Link
              to="/login"
              className="text-xs font-medium text-slate-600 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 whitespace-nowrap shrink-0"
            >
              Kirish sahifasi
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
              aria-label="Mavzuni almashtirish"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="mx-auto w-full max-w-xl py-8">
          {checking ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-emerald-600" />
              <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                Tizim holati tekshirilmoqda...
              </p>
            </div>
          ) : dbUnavailable ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-6 space-y-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Ma’lumotlar bazasi bilan ulanish mavjud emas
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {loadError || 'Platformani sozlash uchun PostgreSQL serveri tayyor bo‘lishi kerak.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={checkStatus}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500"
              >
                <RefreshCw className="h-4 w-4" />
                Qayta tekshirish
              </button>
            </div>
          ) : (
            <>
              <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                Boshlang‘ich tizim sozlash
              </h2>
              <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                Super Admin akkaunti va asosiy platforma parametrlarini kiriting. Bu sahifa faqat bir marta ishlaydi.
              </p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-6">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    1. Super Admin akkaunti
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        To‘liq ism
                      </label>
                      <input
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Masalan: Admin Rahbar"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Login (username)
                      </label>
                      <input
                        required
                        autoComplete="username"
                        value={login}
                        onChange={(e) => setLogin(e.target.value)}
                        placeholder="superadmin"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Parol
                      </label>
                      <div className="relative">
                        <input
                          required
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Kuchli parol"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-3 pr-10 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                          aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Parolni tasdiqlash
                      </label>
                      <input
                        required
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Parolni qayta kiriting"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs pt-1">
                    <span className={hasMinLen ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                      • 8+ belgi
                    </span>
                    <span className={hasUpper ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                      • Katta harf (A-Z)
                    </span>
                    <span className={hasLower ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                      • Kichik harf (a-z)
                    </span>
                    <span className={hasDigit ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                      • Raqam (0-9)
                    </span>
                    <span className={matches ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                      • Mos keladi
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    2. Platforma parametrlari
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Platforma nomi
                      </label>
                      <input
                        required
                        value={platformName}
                        onChange={(e) => setPlatformName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Asosiy domen (ixtiyoriy)
                      </label>
                      <input
                        value={mainDomain}
                        onChange={(e) => setMainDomain(e.target.value)}
                        placeholder="market.example.uz"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        WebApp domeni (ixtiyoriy)
                      </label>
                      <input
                        value={webappDomain}
                        onChange={(e) => setWebappDomain(e.target.value)}
                        placeholder="app.example.uz"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Backend Public URL
                      </label>
                      <input
                        value={backendPublicUrl}
                        onChange={(e) => setBackendPublicUrl(e.target.value)}
                        placeholder="https://api.example.uz"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Frontend Public URL
                      </label>
                      <input
                        value={frontendPublicUrl}
                        onChange={(e) => setFrontendPublicUrl(e.target.value)}
                        placeholder="https://market.example.uz"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Vaqt zonasi
                      </label>
                      <input
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Standart til
                      </label>
                      <select
                        value={defaultLanguage}
                        onChange={(e) => setDefaultLanguage(e.target.value as 'uz' | 'ru' | 'en')}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                      >
                        <option value="uz">O‘zbekcha (lotin)</option>
                        <option value="ru">Русский</option>
                        <option value="en">English</option>
                      </select>
                    </div>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-60 transition-colors"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Tizimni ishga tushirish va davom etish
                </button>
              </form>
            </>
          )}
        </div>

        <div className="flex items-center justify-between text-xs text-slate-400 border-t border-slate-100 dark:border-slate-900 pt-4">
          <span>© 2026 eFootball Market SaaS</span>
          <span>Bir martalik boshlang‘ich konfiguratsiya</span>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Loader2, Moon, Sun } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { ImageWithFallback } from '../components/ui.tsx';

export default function LoginPage() {
  const { setSession, theme, toggleTheme, user } = useAuth();
  const navigate = useNavigate();

  const [needsBootstrap, setNeedsBootstrap] = useState<boolean | null>(null);
  const [login, setLogin] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      if (user.mustChangePassword) navigate('/change-password', { replace: true });
      else if (user.role === 'SUPER_ADMIN') navigate('/super-admin/dashboard', { replace: true });
      else navigate('/admin/dashboard', { replace: true });
    }
  }, [user, navigate]);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/setup/status')
      .then(async (r) => ({ ok: r.ok, status: r.status, data: (await r.json()) as { dbAvailable?: boolean; setupRequired?: boolean; error?: string } }))
      .then(({ status, data }) => {
        if (!active) return;
        if (!data.dbAvailable || status === 503) {
          setError(data.error || 'Ma’lumotlar bazasi bilan ulanish vaqtincha mavjud emas.');
          setNeedsBootstrap(false);
          return;
        }
        if (data.setupRequired) {
          navigate('/setup', { replace: true });
          return;
        }
        setNeedsBootstrap(false);
      })
      .catch(() => {
        if (active) setNeedsBootstrap(false);
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const endpoint = needsBootstrap ? '/api/v1/auth/claim-super-admin' : '/api/v1/auth/login';
      const payload = needsBootstrap
        ? { login: login.trim(), fullName: fullName.trim(), password }
        : { login: login.trim(), password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        error?: string;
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

      if (!res.ok || !data.accessToken || !data.user) {
        setError(data.error || 'Kirishda xatolik yuz berdi.');
        return;
      }

      await setSession(data.accessToken, data.user);
      if (data.user.mustChangePassword) {
        navigate('/change-password', { replace: true });
      } else {
        navigate(data.user.redirectTo || (data.user.role === 'SUPER_ADMIN' ? '/super-admin/dashboard' : '/admin/dashboard'), {
          replace: true,
        });
      }
    } catch {
      setError('Server bilan bog‘lanishda xatolik. Qayta urinib ko‘ring.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-slate-950">
      {/* Left architectural brand panel */}
      <div className="relative hidden lg:flex lg:col-span-7 flex-col justify-between overflow-hidden bg-slate-950 p-12 text-white">
        <ImageWithFallback
          src="/src/assets/images/login_stadium_backdrop_1798723395965.jpg"
          alt="eFootball stadion"
          className="absolute inset-0 h-full w-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/50 to-slate-950/40" />

        <div className="relative z-10 flex items-center justify-between">
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
            eFootball Market SaaS
          </span>
        </div>

        <div className="relative z-10 max-w-xl">
          <p className="text-sm font-medium text-emerald-400">
            Ko‘p-tenantli Bot Constructor platformasi
          </p>
          <h1 className="mt-3 font-display text-4xl font-bold leading-tight tracking-tight text-white">
            Bitta markaziy backend, o‘nlab mustaqil eFootball marketplace botlari.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-slate-300">
            Super Admin va Client Admin boshqaruv panellari yagona xavfsiz kirish oynasi orqali ishlaydi. Har bir mijoz faqat o‘z boti, foydalanuvchilari va tranzaksiyalarini ko‘radi.
          </p>

          <div className="mt-10 grid grid-cols-3 gap-6 border-t border-white/15 pt-6 text-sm">
            <div>
              <p className="font-mono text-lg font-semibold text-white tabular-nums">100%</p>
              <p className="mt-1 text-xs text-slate-300">Tenant ma’lumotlari ajratilgan</p>
            </div>
            <div>
              <p className="font-mono text-lg font-semibold text-white tabular-nums">AES-256</p>
              <p className="mt-1 text-xs text-slate-300">Bot tokenlari shifrlangan</p>
            </div>
            <div>
              <p className="font-mono text-lg font-semibold text-white tabular-nums">Ledger</p>
              <p className="mt-1 text-xs text-slate-300">Tranzaksion balans nazorati</p>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-slate-400">
          <span>PostgreSQL · Telegram Bot API · WebApp SDK</span>
          <Link
            to="/webapp"
            className="inline-flex items-center gap-1.5 text-slate-200 hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
          >
            Telegram WebApp ko‘rinishi <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* Right login form */}
      <div className="lg:col-span-5 flex flex-col justify-between px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <span className="font-display text-base font-bold text-slate-900 dark:text-slate-100 lg:hidden whitespace-nowrap shrink-0">
            eFootball Market SaaS
          </span>
          <div className="ml-auto flex items-center gap-3">
            <Link
              to="/webapp"
              className="text-xs font-medium text-slate-600 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 whitespace-nowrap shrink-0"
            >
              WebApp bozor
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

        <div className="mx-auto w-full max-w-sm py-10">
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {needsBootstrap ? 'Super Admin yaratish' : 'Tizimga kirish'}
          </h2>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            {needsBootstrap
              ? 'Platforma birinchi marta ishga tushmoqda. O‘zingiz uchun boshlang‘ich Super Admin login va parolni belgilang.'
              : 'Login va parolingizni kiriting. Tizim rolingizga qarab tegishli boshqaruv panelini avtomatik ochadi.'}
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            {needsBootstrap && (
              <div>
                <label
                  htmlFor="fullName"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  To‘liq ism
                </label>
                <input
                  id="fullName"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Masalan: Zafar Ziyatov"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="login"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Login (username)
              </label>
              <input
                id="login"
                type="text"
                autoComplete="username"
                required
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                placeholder={needsBootstrap ? 'superadmin' : 'Loginingizni kiriting'}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Parol
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Kamida 8 ta belgi"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-3.5 pr-11 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((p) => !p)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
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
              disabled={submitting || needsBootstrap === null}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-60 transition-colors"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {needsBootstrap ? 'Super Admin sifatida boshlash' : 'Kirish'}
            </button>
          </form>

          {!needsBootstrap && (
            <p className="mt-6 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Client Admin hisobi Super Admin tomonidan yaratiladi. Tenant ID yoki bot ID kiritish talab qilinmaydi — server sizning tenantingizni avtomatik aniqlaydi.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between text-xs text-slate-400 border-t border-slate-100 dark:border-slate-900 pt-4">
          <span>© 2026 eFootball Market SaaS</span>
          <span>Himoyalangan RBAC kirish</span>
        </div>
      </div>
    </div>
  );
}

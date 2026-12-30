import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { EyeIcon, EyeSlashIcon } from '@heroicons/react/24/outline';
import Logo from '../../components/Logo';
import useStore from '../../store/store';
import { userLogin } from '../../services/auth';
import { USE_MOCK } from '../../services/config';

const DEMO_ACCOUNTS = [
  { label: 'Admin', email: 'admin@pharmacy.com', password: 'admin123' },
  { label: 'Pharmacist', email: 'pharmacist@pharmacy.com', password: 'pharma123' },
  { label: 'Doctor', email: 'doctor@pharmacy.com', password: 'doctor123' },
  { label: 'Vendor', email: 'vendor@pharmacy.com', password: 'vendor123' },
];

const SignIn = () => {
  const login = useStore((state) => state.login);
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!email.trim()) next.email = 'Email is required';
    else if (!/\S+@\S+\.\S+/.test(email)) next.email = 'Enter a valid email';
    if (!password) next.password = 'Password is required';
    setErrors(next);
    if (Object.keys(next).length || loading) return;

    setLoading(true);
    const res = await userLogin({ email: email.trim(), password });
    setLoading(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    login(res.data.user, res.data.token);
    // Role-based redirection: App.tsx mounts the route tree for this role.
    navigate(res.data.user.role === 'doctor' ? '/catalogue' : res.data.user.role === 'vendor' ? '/vendor-orders' : '/', { replace: true });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-primary-light via-white to-whiten p-4">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>
        <div className="card p-8">
          <h1 className="text-title-sm font-bold text-black dark:text-white">Sign in</h1>
          <p className="mt-1 text-sm text-body">
            Pharmacists, doctors and vendors use the same sign-in; you will be taken to your own screens.
          </p>

          <form className="mt-6 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
            <div>
              <label className="label" htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                className={`input ${errors.email ? 'input-error' : ''}`}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {errors.email && <p className="field-error">{errors.email}</p>}
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  className={`input pr-10 ${errors.password ? 'input-error' : ''}`}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-bodydark2"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                </button>
              </div>
              {errors.password && <p className="field-error">{errors.password}</p>}
            </div>
            <button type="submit" className="btn-primary mt-2 w-full py-3" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          {USE_MOCK && (
            <div className="mt-6 rounded-lg bg-whiter p-4 dark:bg-meta-4">
              <p className="mb-2 text-xs font-semibold uppercase text-bodydark2">Demo accounts</p>
              <div className="flex flex-col gap-2">
                {DEMO_ACCOUNTS.map((a) => (
                  <button
                    key={a.email}
                    type="button"
                    className="flex items-center justify-between rounded-md border border-stroke bg-white px-3 py-2 text-left text-sm hover:border-primary dark:border-strokedark dark:bg-boxdark"
                    onClick={() => {
                      setEmail(a.email);
                      setPassword(a.password);
                      setErrors({});
                    }}
                  >
                    <span className="font-medium text-black dark:text-white">{a.label}</span>
                    <span className="text-xs text-body">{a.email} / {a.password}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SignIn;

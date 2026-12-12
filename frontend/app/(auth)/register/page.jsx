'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Cookies from 'js-cookie';
import toast from 'react-hot-toast';
import { authAPI } from '../../../lib/api';
import { Loader2 } from 'lucide-react';

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({
    full_name: '', email: '', password: '', role: 'sales_agent',
  });
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const handleGoogleLogin = () => {
    window.location.href = 'http://localhost:5000/api/auth/google';
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await authAPI.register(form);
      Cookies.set('token', res.data.token, { expires: 7 });
      toast.success('Account created successfully!');
      router.push('/dashboard');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#f1f3f6] px-4 py-5 font-[Arial,sans-serif] text-[12px]">
      <div className="w-[300px]">
        <div className="mb-[14px]">
          <div className="text-[17px] font-bold leading-none tracking-[-0.3px]">
            <span className="text-[#202939]">Scrape</span>
            <span className="text-[#5a65d8]">Sense</span>
          </div>
          <h1 className="mt-[14px] text-[18px] font-bold leading-tight text-[#202939]">Create your account</h1>
          <p className="mt-[3px] text-[11px] leading-tight text-[#9096a2]">Start finding decision-makers in minutes.</p>
        </div>

        <div className="rounded-[7px] border border-[#dde1e7] bg-white px-[22px] pb-[18px] pt-[20px] shadow-[0_1px_4px_rgba(25,35,55,0.08)]">
          <button
            type="button"
            onClick={handleGoogleLogin}
            className="flex h-[30px] w-full items-center justify-center gap-[7px] rounded-[6px] border border-[#dfe3e8] bg-white text-[11px] font-semibold text-[#202939] transition hover:bg-[#f8fafc]"
          >
            <svg className="h-[11px] w-[11px]" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
            Sign up with Google
          </button>

          <div className="my-[10px] flex items-center gap-[8px] text-[9px] text-[#9da4af]">
            <div className="h-px flex-1 bg-[#edf0f3]" />
            <span>or sign up with email</span>
            <div className="h-px flex-1 bg-[#edf0f3]" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-[9px]">
            <div>
              <label className="mb-[5px] block text-[10px] font-semibold text-[#697181]">Full name</label>
              <input
                type="text"
                name="full_name"
                value={form.full_name}
                onChange={handleChange}
                placeholder="Ali Raza"
                className="h-[31px] w-full rounded-[6px] border border-[#dfe3e8] px-[10px] text-[11px] text-[#202939] outline-none placeholder:text-[#202939] focus:border-[#5a55c9] focus:ring-2 focus:ring-[#5a55c9]/10"
                required
              />
            </div>

            <div>
              <label className="mb-[5px] block text-[10px] font-semibold text-[#697181]">Work email</label>
              <input
                type="email"
                name="email"
                value={form.email}
                onChange={handleChange}
                placeholder="ali@agency.com"
                className="h-[31px] w-full rounded-[6px] border border-[#dfe3e8] px-[10px] text-[11px] text-[#202939] outline-none placeholder:text-[#9da4af] focus:border-[#5a55c9] focus:ring-2 focus:ring-[#5a55c9]/10"
                required
              />
            </div>

            <div>
              <label className="mb-[5px] block text-[10px] font-semibold text-[#697181]">Password</label>
              <input
                type="password"
                name="password"
                value={form.password}
                onChange={handleChange}
                placeholder="••••••••"
                className="h-[31px] w-full rounded-[6px] border border-[#dfe3e8] px-[10px] text-[11px] tracking-[2px] text-[#202939] outline-none placeholder:text-[#202939] placeholder:tracking-[2px] focus:border-[#5a55c9] focus:ring-2 focus:ring-[#5a55c9]/10"
                required
                minLength={8}
              />
            </div>

            <div>
              <label className="mb-[5px] block text-[10px] font-semibold text-[#697181]">I am a</label>
              <select
                name="role"
                value={form.role}
                onChange={handleChange}
                className="h-[31px] w-full rounded-[6px] border border-[#dfe3e8] bg-white px-[10px] text-[11px] text-[#202939] outline-none focus:border-[#5a55c9] focus:ring-2 focus:ring-[#5a55c9]/10"
              >
                <option value="sales_agent">Freelance Marketer</option>
                <option value="admin">Agency Owner</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-[1px] flex h-[31px] w-full items-center justify-center gap-2 rounded-[6px] bg-[#5a55c9] text-[11px] font-semibold text-white transition hover:bg-[#4d48b7] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading && <Loader2 className="h-3 w-3 animate-spin" />}
              {loading ? 'Creating account...' : 'Create account'}
            </button>
          </form>

          <p className="mt-[9px] text-center text-[10px] text-[#8e95a2]">
            Already registered?{' '}
            <Link href="/login" className="font-medium text-[#4f46a5] hover:underline">Login</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
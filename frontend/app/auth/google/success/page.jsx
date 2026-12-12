'use client';
import { useEffect, Suspense } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import { authAPI } from '../../../../lib/api';

function GoogleSuccessContent() {
  const router = useRouter();

  useEffect(() => {
    let active = true;

    const finalizeGoogleLogin = async () => {
      try {
        // Session token is set via backend HttpOnly cookie; verify via /auth/me
        await authAPI.getMe();
        if (!active) return;
        toast.success('Successfully logged in with Google!');
        router.replace('/dashboard');
      } catch {
        if (!active) return;
        toast.error('Google authentication failed');
        router.replace('/login');
      }
    };

    finalizeGoogleLogin();
    return () => { active = false; };
  }, [router]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50">
      <Loader2 className="h-8 w-8 animate-spin text-blue-600 mb-2" />
      <p className="text-gray-600 font-medium">Completing Google authentication...</p>
    </div>
  );
}

export default function GoogleSuccessPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <GoogleSuccessContent />
    </Suspense>
  );
}
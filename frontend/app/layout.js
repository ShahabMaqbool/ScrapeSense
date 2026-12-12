import { Toaster } from 'react-hot-toast';
import './globals.css';

export const metadata = {
  title: 'ScrapeSense — AI B2B Lead Generation',
  description: 'AI-Based B2B Lead Generation Platform with Automated Outreach',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="bg-gray-50 text-gray-900 antialiased">
        <Toaster position="top-right" toastOptions={{ duration: 3000 }} />
        {children}
      </body>
    </html>
  );
}

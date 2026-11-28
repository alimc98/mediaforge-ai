import type { Metadata, Viewport } from 'next';
import { Vazirmatn } from 'next/font/google';
import { Providers } from '@/app/providers';
import { AppShell } from '@/components/layout/app-shell';
import '@/app/globals.css';

/**
 * Vazirmatn — primary UI font for Persian (RTL). Loaded via next/font so it
 * is self-hosted, preloaded, and zero-layout-shift. English UI keeps the
 * system font stack; Persian applies Vazirmatn (see globals.css).
 */
const vazirmatn = Vazirmatn({
  subsets: ['arabic', 'latin'],
  variable: '--font-vazirmatn',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'MediaForge AI',
    template: '%s · MediaForge AI',
  },
  description: 'Professional AI media studio — image & video generation powered by OpenRouter.',
  applicationName: 'MediaForge AI',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#0d0d12' },
    { media: '(prefers-color-scheme: light)', color: '#faf9f7' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning className={vazirmatn.variable}>
      <body>
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
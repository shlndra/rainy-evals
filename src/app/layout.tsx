import type { Metadata } from "next";
import { Plus_Jakarta_Sans, Source_Code_Pro } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
});

const sourceCodePro = Source_Code_Pro({
  subsets: ["latin"],
  variable: "--font-source-code-pro",
});

export const metadata: Metadata = {
  title: "rainy-evals — 50-Question RAG Chatbot Scorecard",
  description:
    "A friendly, rainy-day evaluation suite where anyone can run 50 questions (including 10 abstention traps) against a RAG chatbot and see exactly how many it gets right.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${jakarta.variable} ${sourceCodePro.variable}`}>
      <body className="min-h-screen antialiased selection:bg-[#2b6cb0]/20 selection:text-[#1e3142]">
        {children}
      </body>
    </html>
  );
}

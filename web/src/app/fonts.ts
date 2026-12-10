import { Newsreader, Schibsted_Grotesk } from 'next/font/google';

export const grotesk = Schibsted_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  variable: '--font-grotesk',
  display: 'swap',
});

// The answer is reading text, so it gets a text face.
export const reading = Newsreader({
  subsets: ['latin'],
  weight: ['400'],
  style: ['normal', 'italic'],
  variable: '--font-reading',
  display: 'swap',
});

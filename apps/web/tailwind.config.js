/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Brand palette. Maroon is sampled from the logo background.
        maroon: '#410607',
        gold: '#D4AF37',
        ivory: '#FAF8F5',
        charcoal: '#22252A',
        teal: '#3A6B68',
        champagne: '#F3E5AB',
        ink: '#22252A',
        surface: '#FAF8F5',
      },
    },
  },
  plugins: [],
};

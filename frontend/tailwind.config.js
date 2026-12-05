/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        clinic: {
          bg: '#FAF8F4',
          surface: '#FFFFFF',
          teal: '#0F6B5E',
          amber: '#C87D32',
          darkBg: '#141615',
          darkSurface: '#1D211F',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

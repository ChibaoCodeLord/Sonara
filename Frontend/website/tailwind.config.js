/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        sonara: {
          base: 'rgb(var(--bg-base) / <alpha-value>)',
          surface: 'rgb(var(--bg-surface) / <alpha-value>)',
          elevated: 'rgb(var(--bg-elevated) / <alpha-value>)',
          card: 'rgb(var(--bg-card) / <alpha-value>)',
          cardHover: 'rgb(var(--bg-hover) / <alpha-value>)',
          field: 'rgb(var(--bg-field) / <alpha-value>)',
          text: 'rgb(var(--text-primary) / <alpha-value>)',
          secondary: 'rgb(var(--text-secondary) / <alpha-value>)',
          muted: 'rgb(var(--text-muted) / <alpha-value>)',
          subtext: 'rgb(var(--text-subtle) / <alpha-value>)',
          accent: '#E5383B',
          accentHover: '#F04F52',
          accentActive: '#C92C30',
          link: 'rgb(var(--text-accent) / <alpha-value>)',
          error: 'rgb(var(--text-error) / <alpha-value>)',
          success: 'rgb(var(--text-success) / <alpha-value>)',
          warning: 'rgb(var(--text-warning) / <alpha-value>)',
          border: 'rgb(var(--border) / <alpha-value>)',
          borderLight: 'rgb(var(--border-strong) / <alpha-value>)',
          overlay: 'rgb(var(--overlay) / <alpha-value>)',
          track: 'rgb(var(--track) / <alpha-value>)',
          trackHover: 'rgb(var(--track-hover) / <alpha-value>)',
          primary: '#E5383B',
          ruby: '#C92C30',
          crimson: '#C42B2E',
          coral: '#F04F52',
        }
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        art: '6px',
        ui: '10px',
      },
      transitionDuration: {
        DEFAULT: '150ms',
      },
      animation: {
        'hum-ripple': 'humRipple 1.6s cubic-bezier(0.22, 1, 0.36, 1) infinite',
        'equalizer': 'equalizer 1s ease-in-out infinite alternate',
      },
      keyframes: {
        humRipple: {
          '0%': { transform: 'scale(0.95)', opacity: '0.55' },
          '100%': { transform: 'scale(1.65)', opacity: '0' },
        },
        equalizer: {
          '0%': { height: '22%' },
          '100%': { height: '100%' },
        }
      }
    },
  },
  plugins: [],
};

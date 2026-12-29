// Builds public/tailwind.css (replaces the cdn.tailwindcss.com script, which styled the page
// in the browser after load and caused a flash of unstyled content on phones).
// Theme settings are copied from the old inline `tailwind.config` in public/index.html.
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./public/index.html', './public/anchor-link.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        serif: ['Newsreader', 'Georgia', 'serif'],
      },
      colors: {
        forest: '#1B3022',
        moss: '#3A5A40',
        sage: '#588157',
        softsage: '#A3B18A',
        mist: '#F4F6F3',
        ink: '#1F2421',
        terracotta: '#B55D4C',
        amberq: '#C88A3B',
      },
    },
  },
};

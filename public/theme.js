// Set the saved theme before the first paint. Leave the dark default if storage is blocked.
try {
  document.documentElement.classList.toggle(
    'dark',
    (localStorage.getItem('slopworks.theme') ?? localStorage.getItem('frame.theme')) !== 'light',
  )
} catch {}

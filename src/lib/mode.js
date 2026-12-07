export const MODE = import.meta.env.MODE === 'admin' || import.meta.env.VITE_APP_MODE === 'admin' ? 'admin' : 'student'

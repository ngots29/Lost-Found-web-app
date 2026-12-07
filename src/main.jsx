import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { configured } from './api/supabaseClient'
import { AuthProvider } from './lib/AuthContext.jsx'
import AppRoutes from './router.jsx'
import { MODE } from './lib/mode.js'
import './index.css'
document.title = MODE === 'admin' ? 'PCU Lost and Found – Staff' : 'PCU Dasmariñas Lost and Found System'
function SetupNeeded() {
  return (<div className="style-main-1"><div className="card style-main-2"><h1 className="style-main-3">Setup needed</h1>
    <p className="style-main-4">The website cannot reach its database yet. Create a file named <b>.env</b> in the project folder (next to package.json) with:</p>
    <pre className="style-main-5">{'VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co\nVITE_SUPABASE_ANON_KEY=your-anon-public-key'}</pre>
    <p className="style-main-6">Find both values in Supabase under Project Settings, then API. Stop the server (Ctrl+C) and run <b>npm run dev</b> again.</p></div></div>)
}
const root = createRoot(document.getElementById('root'))
root.render(configured
  ? <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><AuthProvider><AppRoutes /></AuthProvider></BrowserRouter>
  : <SetupNeeded />)

if (import.meta.hot) import.meta.hot.dispose(() => root.unmount())

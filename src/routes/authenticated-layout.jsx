import AuthGate from '../components/auth/AuthGate.jsx'
import AppShell from '../components/AppShell.jsx'
export default function AuthedLayout() { return <AuthGate><AppShell /></AuthGate> }

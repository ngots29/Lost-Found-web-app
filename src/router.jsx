import { Navigate, Route, Routes } from 'react-router-dom'
import { RequireRole } from './components/auth/AuthGate.jsx'
import { useAuth } from './lib/AuthContext.jsx'
import { MODE } from './lib/mode.js'
import Login from './routes/student-login.jsx'
import Register from './routes/student-registration.jsx'
import AdminLogin from './routes/staff-login.jsx'
import ResetPasswordPage from './components/auth/ResetPasswordPage.jsx'
import Authed from './routes/authenticated-layout.jsx'
import Dashboard from './routes/authenticated/dashboard.jsx'
import Browse from './routes/authenticated/browse-items.jsx'
import PostDetail from './routes/authenticated/post-details.jsx'
import Report from './routes/authenticated/report.jsx'
import MyPosts from './routes/authenticated/my-posts.jsx'
import Notifications from './routes/authenticated/notifications.jsx'
import Profile from './routes/authenticated/profile.jsx'
import Settings from './routes/authenticated/settings.jsx'
import Help from './routes/authenticated/help.jsx'
import Security from './routes/authenticated/security.jsx'
import AdminIndex from './routes/authenticated/admin-dashboard.jsx'
import AdminStudents from './routes/authenticated/admin-students.jsx'
import AdminPosts from './routes/authenticated/admin-posts.jsx'
import AdminClaims from './routes/authenticated/admin-claims.jsx'
import AdminCategories from './routes/authenticated/admin-categories.jsx'
import AdminAnnouncements from './routes/authenticated/admin-announcements.jsx'
import MyClaims from './routes/authenticated/my-claims.jsx'
function StaffHome() {
  const { profile, loading } = useAuth()
  if (loading) return <p className="style-AuthGate-1" role="status">Loading staff portal…</p>
  return <Navigate to={profile ? (profile.role === 'security' ? '/security' : '/admin') : '/login'} replace />
}
export default function AppRoutes() {
  const staff = MODE === 'admin'
  return (<Routes>
    {staff ? <><Route index element={<StaffHome />} /><Route path="login" element={<AdminLogin />} /><Route path="admin/login" element={<AdminLogin />} /><Route path="reset-password" element={<ResetPasswordPage />} /></>
      : <><Route index element={<Navigate to="/login" replace />} /><Route path="login" element={<Login />} /><Route path="register" element={<Register />} /><Route path="reset-password" element={<ResetPasswordPage />} /></>}
    <Route element={<Authed />}>
      {staff ? <>
        <Route path="admin" element={<RequireRole role="admin" />}><Route index element={<AdminIndex />} /><Route path="students" element={<AdminStudents />} /><Route path="posts" element={<AdminPosts />} />
          <Route path="claims" element={<AdminClaims />} /><Route path="categories" element={<AdminCategories />} /><Route path="announcements" element={<AdminAnnouncements />} /></Route>
        <Route path="security" element={<RequireRole role="security" />}><Route index element={<Security />} /></Route>
        <Route element={<RequireRole role="admin" />}><Route path="report" element={<Report />} /></Route>
      </> : <Route element={<RequireRole role="student" />}><Route path="dashboard" element={<Dashboard />} /><Route path="browse" element={<Browse />} /><Route path="report" element={<Report />} /><Route path="my-posts" element={<MyPosts />} /><Route path="my-claims" element={<MyClaims />} /></Route>}
      <Route path="browse/:postId" element={<PostDetail />} />
      <Route path="notifications" element={<Notifications />} /><Route path="profile" element={<Profile />} /><Route path="settings" element={<Settings />} /><Route path="help" element={<Help />} />
    </Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>)
}

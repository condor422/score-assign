import { Navigate, Route, Routes } from 'react-router-dom';
import { useSession } from './auth/SessionContext';
import { AppLayout } from './components/AppLayout';
import { HelpButton } from './components/HelpButton';
import { SignInPage } from './pages/SignInPage';
import { SignUpPage } from './pages/SignUpPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProgramPage } from './pages/ProgramPage';
import { LibraryPage } from './pages/LibraryPage';
import { MusiciansPage } from './pages/MusiciansPage';
import { AssignmentBoardPage } from './pages/AssignmentBoardPage';
import { FormBuilderPage } from './pages/FormBuilderPage';
import { BillingPage } from './pages/BillingPage';
import { TeamPage } from './pages/TeamPage';
import { ProfilePage } from './pages/ProfilePage';
import { ContactPage } from './pages/ContactPage';
import { AdminPage } from './pages/AdminPage';
import { PublicIntakePage } from './pages/PublicIntakePage';
import { MusicianPortalPage } from './pages/MusicianPortalPage';
import { ConfirmRegistrationPage } from './pages/ConfirmRegistrationPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { AcceptInvitePage } from './pages/AcceptInvitePage';

export function App(): JSX.Element {
  const { session, loading } = useSession();

  if (loading) {
    return <div className="grid min-h-screen place-items-center text-sm text-slate-500">Loading…</div>;
  }

  return (
    <Routes>
      {/* Public: the musician-facing intake form and portal. */}
      <Route path="/register/:formSlug" element={
          <>
            <PublicIntakePage />
            <HelpButton topic="intake" />
          </>
        } />
      <Route path="/confirm-registration" element={
          <>
            <ConfirmRegistrationPage />
            <HelpButton topic="intake" />
          </>
        } />
      {/* Emailed links: usable whether or not someone is signed in. */}
      <Route path="/verify-email" element={
          <>
            <VerifyEmailPage />
            <HelpButton topic="sign-up" />
          </>
        } />
      <Route path="/reset-password" element={
          <>
            <ResetPasswordPage />
            <HelpButton topic="sign-in" />
          </>
        } />
      <Route path="/accept-invite" element={
          <>
            <AcceptInvitePage />
            <HelpButton topic="sign-in" />
          </>
        } />
      <Route path="/musician/*" element={
          <>
            <MusicianPortalPage />
            <HelpButton topic="portal" />
          </>
        } />

      {session ? (
        <Route element={<AppLayout />} path="/">
          <Route index element={<DashboardPage />} />
          <Route path="program" element={<ProgramPage />} />
          <Route path="library" element={<LibraryPage />} />
          <Route path="musicians" element={<MusiciansPage />} />
          <Route path="assignments" element={<AssignmentBoardPage />} />
          <Route path="form" element={<FormBuilderPage />} />
          {session.user.role === 'owner' || session.user.role === 'admin' ? (
            <Route path="team" element={<TeamPage />} />
          ) : null}
          {session.user.role === 'owner' ? <Route path="billing" element={<BillingPage />} /> : null}
          <Route path="profile" element={<ProfilePage />} />
          <Route path="contact" element={<ContactPage />} />
          {session.user.isPlatformAdmin ? <Route path="admin" element={<AdminPage />} /> : null}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      ) : (
        <>
          <Route path="/sign-in" element={
              <>
                <SignInPage />
                <HelpButton topic="sign-in" />
              </>
            } />
          <Route path="/sign-up" element={
              <>
                <SignUpPage />
                <HelpButton topic="sign-up" />
              </>
            } />
          <Route path="/forgot-password" element={
              <>
                <ForgotPasswordPage />
                <HelpButton topic="sign-in" />
              </>
            } />
          <Route path="*" element={<Navigate to="/sign-in" replace />} />
        </>
      )}
    </Routes>
  );
}

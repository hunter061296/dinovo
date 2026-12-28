import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./lib/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { Layout } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage } from "./pages/DashboardPage";
import { UsersPage } from "./pages/UsersPage";
import { FloorPlanPage } from "./pages/FloorPlanPage";
import { FloorPlanSettingsPage } from "./pages/FloorPlanSettingsPage";
import { ReservationsPage } from "./pages/ReservationsPage";
import { ReservationsPrintPage } from "./pages/ReservationsPrintPage";
import { WaitlistPage } from "./pages/WaitlistPage";
import { GuestbookPage } from "./pages/GuestbookPage";
import { GuestProfilePage } from "./pages/GuestProfilePage";
import { ShiftsPage } from "./pages/ShiftsPage";
import { RestaurantSettingsPage } from "./pages/RestaurantSettingsPage";
import { RestaurantsPage } from "./pages/RestaurantsPage";
import { BookPage } from "./pages/BookPage";
import { OnlineBookingPage } from "./pages/OnlineBookingPage";
import { ReportsPage } from "./pages/ReportsPage";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          {/* For guests: no sign-in. */}
          <Route path="/book/:slug" element={<BookPage />} />
          <Route path="/booking/:token" element={<OnlineBookingPage />} />

          <Route element={<ProtectedRoute />}>
            {/* Deliberately outside <Layout> — no nav/sidebar to hide for a print stylesheet. */}
            <Route path="/reservations/print" element={<ReservationsPrintPage />} />

            <Route element={<Layout />}>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/floor-plan" element={<FloorPlanPage />} />
              <Route path="/reservations" element={<ReservationsPage />} />
              <Route path="/waitlist" element={<WaitlistPage />} />
              <Route path="/guests" element={<GuestbookPage />} />
              <Route path="/guests/:id" element={<GuestProfilePage />} />

              <Route element={<ProtectedRoute roles={["ADMIN", "MANAGER"]} />}>
                <Route path="/floor-plan/settings" element={<FloorPlanSettingsPage />} />
                <Route path="/shifts" element={<ShiftsPage />} />
                <Route path="/reports" element={<ReportsPage />} />
                <Route path="/settings" element={<RestaurantSettingsPage />} />
              </Route>

              <Route element={<ProtectedRoute roles={["ADMIN"]} />}>
                <Route path="/users" element={<UsersPage />} />
              </Route>

              <Route element={<ProtectedRoute platform />}>
                <Route path="/restaurants" element={<RestaurantsPage />} />
              </Route>
            </Route>
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

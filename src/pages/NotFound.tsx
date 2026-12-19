import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import { BottomNav } from "@/components/BottomNav";

const NotFound = () => {
  const location = useLocation();
  const { user } = useAuth();
  const isClient = user?.roles.includes("CLIENT");

  useEffect(() => {
    console.error(
      "404 Error: User attempted to access non-existent route:",
      location.pathname
    );
  }, [location.pathname]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background pb-20">
      <div className="text-center space-y-4">
        <h1 className="text-5xl font-semibold text-foreground">404</h1>
        <p className="text-base text-muted-foreground">Oops! Page not found</p>
        <Link to={isClient ? "/portal" : user ? "/" : "/login"} className="text-sm text-primary hover:underline">
          Return to Home
        </Link>
      </div>
      {user && !isClient && <BottomNav />}
    </div>
  );
};

export default NotFound;

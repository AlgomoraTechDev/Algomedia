import LoginForm from "./login-form";
import { isFirebaseWebConfigured } from "../lib/firebase/config";
import { isSupabaseConfigured } from "../lib/supabase/config";

export default function Home() {
  return (
    <LoginForm
      supabaseConfigured={isSupabaseConfigured()}
      firebaseConfigured={isFirebaseWebConfigured()}
    />
  );
}

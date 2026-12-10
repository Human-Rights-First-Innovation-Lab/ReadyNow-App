import { createContext } from "react";

/** Portal/native-modal surfaces must conceal their own separately hosted UI. */
export const SensitiveContentPrivacyContext = createContext<{ covered: boolean; label?: string }>({ covered: false });

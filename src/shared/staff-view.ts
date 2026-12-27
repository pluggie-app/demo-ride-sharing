import * as z from "zod";
import { PERMISSIONS, StaffRole, type Permission } from "../core/support";

const permission = z.enum(Object.keys(PERMISSIONS) as [Permission, ...Permission[]]);
/** Who is at the desk and what they may do. The panel shows nothing else. */
export const StaffView = z.object({ role: StaffRole, name: z.string(), may: z.array(permission), refundLimit: z.number() });
export type StaffView = z.infer<typeof StaffView>;

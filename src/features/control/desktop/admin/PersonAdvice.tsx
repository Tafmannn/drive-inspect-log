/** The suggestion for one person. Nothing changes until a button is pressed, and the ones that let someone in or email them ask first. */
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { useActivateUser, useResendInvite } from "@/hooks/useUserManagement";
import { quiet, small, Suggestion } from "../JobAdvice";
import { Act } from "../job/parts";
import type { PersonLine } from "./people";

export function NewInvite({ userId, email, busy }: { userId: string; email: string; busy?: boolean }) {
  const invite = useResendInvite();
  return (
    <ConfirmAction
      title="Send a new invite?" description={`This emails ${email} a new link to choose their password. Any earlier link stops working.`} confirm="Send invite" onConfirm={() => invite.mutate(userId)}
      trigger={<Button size="sm" variant="outline" className={quiet} disabled={busy || invite.isPending}>Send a new invite</Button>}
    />
  );
}

export function PersonAdvice({ line, onEdit, resend }: { line: PersonLine; onEdit?: () => void; /** The person page has its own place for a new invite. */ resend?: boolean }) {
  const activate = useActivateUser();
  const need = line.needs[0];
  if (!need) return null;
  const { advice } = need;
  return (
    <Suggestion title={advice.title} reason={advice.reason}>
      {advice.action === "open" && <Button asChild size="sm" className={small}><Link to={advice.to}>{advice.button}</Link></Button>}
      {advice.action === "edit" && onEdit && <Act main onClick={onEdit}>{advice.button}</Act>}
      {advice.action === "activate" && (
        <ConfirmAction
          title={`Let ${line.name} in?`} description="They will be able to use the app as soon as they have chosen a password." confirm="Activate" onConfirm={() => activate.mutate(line.id)}
          trigger={<Button size="sm" className={small} disabled={activate.isPending}>{advice.button}</Button>}
        />
      )}
      {advice.action === "activate" && resend && <NewInvite userId={line.id} email={line.email} />}
    </Suggestion>
  );
}

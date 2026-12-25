/** Asks before an account change goes through, with a line to fill in when it needs a reason. */
import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

interface ConfirmActionProps { title: string; description: string; trigger: ReactNode; onConfirm: () => void; /** What the button that goes ahead says. */ confirm?: string }

export function ConfirmAction({ title, description, trigger, onConfirm, confirm = "Confirm" }: ConfirmActionProps) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-sm">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-xs">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 sm:h-8 text-xs">Cancel</AlertDialogCancel>
          <AlertDialogAction className="h-11 sm:h-8 text-xs" onClick={onConfirm}>{confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ConfirmActionWithInput({ title, description, inputLabel, inputValue, onInputChange, trigger, onConfirm, confirm = "Confirm" }: ConfirmActionProps & {
  inputLabel: string; inputValue: string; onInputChange: (v: string) => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-sm">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-xs">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="py-2">
          <Label className="text-[11px]">{inputLabel}</Label>
          <Input className="h-11 sm:h-8 text-xs mt-1" value={inputValue} onChange={(e) => onInputChange(e.target.value)} />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 sm:h-8 text-xs">Cancel</AlertDialogCancel>
          <AlertDialogAction className="h-11 sm:h-8 text-xs" onClick={onConfirm}>{confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

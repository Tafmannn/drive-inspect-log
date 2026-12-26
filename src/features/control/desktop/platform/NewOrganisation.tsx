/** Adds an organisation by name, then opens its set-up. */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { createOrganisation } from "@/lib/adminApi";

export function NewOrganisation({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => createOrganisation(name.trim()),
    onSuccess: (org) => {
      for (const queryKey of [["platform"], ["control-organisations"], ["organisations"]]) void qc.invalidateQueries({ queryKey });
      setName("");
      onOpenChange(false);
      void navigate(`/super-admin/orgs/${org.id}/complete?created=1`);
    },
    onError: (e: Error) => toast({ title: "Couldn't add the organisation", description: e.message, variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!create.isPending) onOpenChange(next); }}>
      <DialogContent className="max-w-sm">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !create.isPending) create.mutate(); }}>
          <DialogHeader>
            <DialogTitle>New organisation</DialogTitle>
            <DialogDescription>Give it a name. Its details, branding and plan come next, and you can finish them later.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="new-organisation">Name</Label>
            <Input id="new-organisation" value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder="As their customers know it" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancel</Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>{create.isPending ? "Adding" : "Add organisation"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

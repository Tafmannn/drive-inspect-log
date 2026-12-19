import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { resolveBackTarget } from "@/lib/navigationUtils";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AppHeader } from "@/components/AppHeader";
import { FormSkeleton } from "@/components/skeletons";
import { BottomNav } from "@/components/BottomNav";
import { PhotoViewer } from "@/components/PhotoViewer";
import { resolveMediaUrlAsync } from "@/lib/mediaResolver";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { hapticSuccess, hapticError } from "@/lib/haptics";
import { useCreateExpense, useUpdateExpense, useUploadReceipt } from "@/hooks/useExpenses";
import { EXPENSE_CATEGORIES } from "@/lib/expenseApi";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, Camera, ImagePlus, X, ScanLine } from "lucide-react";
import type { Job } from "@/lib/types";
import { useAuth } from "@/context/AuthContext";
import { loadDraft, clearDraft, draftKey } from "@/lib/autosave";
import { readExpenseDraft, writeExpenseDraft, deleteExpenseDraft, restoreExpenseFiles, type ExpenseDraft } from "@/lib/expenseDraftStore";
import { UKPlate } from "@/components/UKPlate";
import { ocrReceipt } from "@/lib/visionApi";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

type PendingReceipt = { id: string; file: File; preview: string };
type ExistingReceipt = { id: string; url: string };

export const ExpenseForm = () => {
  const { user } = useAuth();
  const { expenseId } = useParams();
  const [params] = useSearchParams();
  return <ExpenseFormPage key={`${user?.id ?? "local"}:${expenseId ?? "new"}:${params.get("jobId") ?? ""}`} />;
};

function ExpenseFormPage() {
  const navigate = useNavigate();
  const { canUseGallery, user } = useAuth();
  const { expenseId } = useParams();
  const [searchParams] = useSearchParams();
  const initialJobId = searchParams.get("jobId") || "";
  const [jobId, setJobId] = useState(initialJobId);

  const isEdit = Boolean(expenseId);
  const legacyDraftKey = draftKey("expense", initialJobId);
  const DRAFT_KEY = draftKey("expense", (user?.id ?? "local") + ":" + initialJobId);

  const [job, setJob] = useState<Job | null>(null);
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState("");
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  // Optional accounting detail. Only sent when filled in (or when editing an
  // expense that already carries them), so logging an expense never depends
  // on these fields.
  const [supplier, setSupplier] = useState("");
  const [vatAmount, setVatAmount] = useState("");
  const [hadExtras, setHadExtras] = useState(false);
  const [receiptFiles, setReceiptFiles] = useState<PendingReceipt[]>([]);
  const [existingReceipts, setExistingReceipts] = useState<ExistingReceipt[]>([]);
  const [saving, setSaving] = useState(false);
  const [loadingExpense, setLoadingExpense] = useState(isEdit);
  const [loadError, setLoadError] = useState(false);
  const [jobs, setJobs] = useState<Pick<Job, "id" | "external_job_number" | "vehicle_reg">[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsError, setJobsError] = useState(false);
  const [jobSearch, setJobSearch] = useState("");
  const jobSearchVersion = useRef(0);
  const [selectedJob, setSelectedJob] = useState<Pick<Job, "id" | "external_job_number" | "vehicle_reg"> | null>(null);
  const [draftReady, setDraftReady] = useState(isEdit);
  const [draftBusy, setDraftBusy] = useState(false);
  const [showDraftDialog, setShowDraftDialog] = useState(false);
  const [scanning, setScanning] = useState(false);
  // WORKFLOW-007: if the expense row is created but a later receipt upload
  // fails, retrying handleSubmit must resume (upload remaining receipts to
  // the already-created row) rather than create a second expense record.
  const [createdExpenseId, setCreatedExpenseId] = useState<string | null>(null);
  const submitting = useRef(false);
  const receiptRef = useRef(receiptFiles);
  receiptRef.current = receiptFiles;
  const draftQueue = useRef<Promise<unknown>>(Promise.resolve());
  const draftRetired = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const createExpense = useCreateExpense();
  const updateExpense = useUpdateExpense();
  const uploadReceipt = useUploadReceipt();

  // ─── Autosave ─────────────────────────────────────────

  const draftData = useMemo<ExpenseDraft>(() => ({ jobId, category, amount, date, time, label, notes, supplier, vatAmount, createdExpenseId }), [jobId, category, amount, date, time, label, notes, supplier, vatAmount, createdExpenseId]);
  const saveDraftNow = useCallback((data: ExpenseDraft, files: PendingReceipt[]) => {
    const pending = draftQueue.current.catch(() => {}).then(() => writeExpenseDraft(DRAFT_KEY, data, files));
    draftQueue.current = pending;
    return pending;
  }, [DRAFT_KEY]);

  useEffect(() => {
    if (isEdit || !draftReady || saving || draftBusy || draftRetired.current) return;
    const timer = setTimeout(() => {
      if (draftRetired.current) return;
      void saveDraftNow(draftData, receiptFiles).catch(() => {
        toast({ title: "Expense draft not saved", description: "Local storage is unavailable. Keep this page open until you can save.", variant: "destructive" });
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [draftData, receiptFiles, isEdit, draftReady, saving, draftBusy, saveDraftNow]);

  useEffect(() => {
    if (isEdit) return;
    let cancelled = false;
    void (async () => {
      try {
        // Only migrate a legacy job-scoped draft; never restore global data
        // belonging to an unknown previous account.
        const draft = await readExpenseDraft(DRAFT_KEY) ??
          (initialJobId ? loadDraft<ExpenseDraft>(legacyDraftKey)?.data : undefined);
        if (cancelled || !draft || (initialJobId && draft.jobId !== initialJobId)) return;
        setJobId(draft.jobId);
        setCategory(draft.category);
        setAmount(draft.amount);
        setDate(draft.date);
        setTime(draft.time);
        setLabel(draft.label);
        setNotes(draft.notes);
        setSupplier(draft.supplier ?? "");
        setVatAmount(draft.vatAmount ?? "");
        setCreatedExpenseId(draft.createdExpenseId ?? null);
        setReceiptFiles(restoreExpenseFiles(draft).map(receipt => ({ ...receipt, preview: URL.createObjectURL(receipt.file) })));
      } catch {
        if (!cancelled) toast({ title: "Could not restore draft", description: "Local expense storage is unavailable.", variant: "destructive" });
      } finally {
        if (!cancelled) setDraftReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [DRAFT_KEY, initialJobId, legacyDraftKey, isEdit]);

  const navigateBack = () => {
    void navigate(resolveBackTarget(searchParams, initialJobId ? `/expenses?jobId=${initialJobId}` : "/expenses"), { replace: true });
  };
  const clearDraftAndNavigateBack = async () => {
    draftRetired.current = true;
    if (!isEdit) {
      await draftQueue.current.catch(() => {});
      // Never report an expense as unsaved solely because local cleanup failed.
      await deleteExpenseDraft(DRAFT_KEY).catch(() => {});
      clearDraft(legacyDraftKey);
    }
    navigateBack();
  };

  const keepDraft = async () => {
    setDraftBusy(true);
    // Stop any delayed autosave from overwriting the explicit snapshot.
    draftRetired.current = true;
    try {
      await saveDraftNow(draftData, receiptFiles);
      clearDraft(legacyDraftKey);
      toast({ title: "Draft kept on this phone", description: "Find it at the top of Expenses to resume." });
      navigateBack();
    } catch {
      draftRetired.current = false;
      toast({ title: "Could not keep draft", description: "Your details and receipts are still here. Retry or save the expense.", variant: "destructive" });
    } finally { setDraftBusy(false); }
  };

  // The global add route needs a job selector; RLS applies to this query.
  const searchJobs = useCallback(async (term: string) => {
    const version = ++jobSearchVersion.current;
    setJobsLoading(true);
    setJobsError(false);
    try {
      let query = supabase.from("jobs")
        .select("id, external_job_number, vehicle_reg")
        .eq("is_hidden", false)
        .order("created_at", { ascending: false });
      // PostgREST filter syntax is not user input: only allow reference/plate
      // characters before interpolating the search fragment.
      const text = term.trim().replace(/[^a-zA-Z0-9 -]/g, "");
      if (text) query = query.or(`external_job_number.ilike.%${text}%,vehicle_reg.ilike.%${text}%`);
      const { data, error } = await query.limit(100);
      if (error) throw error;
      if (version === jobSearchVersion.current) setJobs(data ?? []);
    } catch {
      if (version === jobSearchVersion.current) setJobsError(true);
    } finally {
      if (version === jobSearchVersion.current) setJobsLoading(false);
    }
  }, []);
  useEffect(() => {
    if (isEdit || initialJobId) return;
    const timer = window.setTimeout(() => void searchJobs(jobSearch), 250);
    return () => { clearTimeout(timer); ++jobSearchVersion.current; };
  }, [isEdit, initialJobId, searchJobs, jobSearch]);

  useEffect(() => {
    if (isEdit || initialJobId || !jobId) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase.from("jobs").select("id, external_job_number, vehicle_reg").eq("id", jobId).single();
        if (error || !data) throw error ?? new Error("Job not found");
        if (!cancelled) setSelectedJob(data);
      } catch {
        if (!cancelled) setSelectedJob(null);
      }
    })();
    return () => { cancelled = true; };
  }, [isEdit, initialJobId, jobId]);

  // ─── Load Job & Existing Expense ──────────────────────

  useEffect(() => {
    const loadJobAndExpense = async () => {
      // Load job from URL param (create mode or scoped edit)
      if (initialJobId) {
        const { data } = await supabase
          .from("jobs")
          .select("*")
          .eq("id", initialJobId)
          .single();
        setJob(data as Job | null);
      }

      if (!expenseId) return;

      const { data: expense, error } = await supabase
        .from("expenses")
        .select("*")
        .eq("id", expenseId)
        .single();

      if (error || !expense) {
        setLoadError(true);
        console.error("Failed to load expense", error);
        toast({
          title: "Error",
          description: "Unable to load this expense. Please try again.",
          variant: "destructive",
        });
        setLoadingExpense(false);
        return;
      }

      if (expense) {
        setCategory(expense.category);
        setAmount(String(expense.amount));
        setDate(expense.date);
        setTime(expense.time || "");
        setLabel(expense.label || "");
        setNotes(expense.notes || "");
        setSupplier(expense.supplier || "");
        setVatAmount(expense.vat_amount != null ? String(expense.vat_amount) : "");
        setHadExtras(expense.supplier != null || expense.vat_amount != null);

        // Hydrate job_id from the persisted record (critical for edit-from-global flow)
        if (expense.job_id) {
          setJobId(expense.job_id);
          // Also load the associated job if not already loaded
          if (initialJobId !== expense.job_id) {
            const { data: jobData } = await supabase
              .from("jobs")
              .select("*")
              .eq("id", expense.job_id)
              .single();
            setJob(jobData as Job | null);
          }
        }
      }

      // Load existing receipts for this expense
      const { data: receipts, error: rErr } = await supabase
        .from("expense_receipts")
        .select("id, url")
        .eq("expense_id", expenseId);

      if (rErr) {
        console.error("Failed to load receipts", rErr);
      }

      // Resolve each receipt URL for display. New receipts carry a signed
      // expense-receipts URL (passed through unchanged); legacy receipts stored
      // a now-private vehicle-photos URL and are re-signed here.
      const rawReceipts = (receipts ?? []) as ExistingReceipt[];
      const resolvedReceipts = await Promise.all(
        rawReceipts.map(async (r) => ({
          ...r,
          url: (await resolveMediaUrlAsync(r.url)) ?? r.url,
        })),
      );
      setExistingReceipts(resolvedReceipts);
      setLoadingExpense(false);
    };

    loadJobAndExpense();
  }, [expenseId, initialJobId]);

  const handleFileSelect = (files: FileList | null) => {
    if (!files || submitting.current) return;
    const newFiles: PendingReceipt[] = [];
    for (const file of Array.from(files)) {
      const preview = URL.createObjectURL(file);
      newFiles.push({ id: crypto.randomUUID(), file, preview });
    }
    setReceiptFiles(prev => [...prev, ...newFiles]);

    if (newFiles.length > 0 && !amount) {
      void handleOcrScan(newFiles[0].file);
    }
  };

  const handleOcrScan = async (file: File) => {
    setScanning(true);
    try {
      const result = await ocrReceipt(file);
      if (result) {
        if (result.amount && !amount) setAmount(String(result.amount));
        if (result.date && date === new Date().toISOString().slice(0, 10)) setDate(result.date);
        if (result.vendor && !label) setLabel(result.vendor);
        if (result.vendor && !supplier) setSupplier(result.vendor);
      }
    } catch (err) {
      console.error("OCR failed", err);
      toast({
        title: "Scan failed",
        description: "We couldn't read this receipt automatically. You can still enter details manually.",
        variant: "destructive",
      });
    } finally {
      setScanning(false);
    }
  };

  const handleRemoveNewReceipt = (index: number) => {
    if (submitting.current) return;
    setReceiptFiles(prev => {
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      if (removed?.preview) URL.revokeObjectURL(removed.preview);
      return next;
    });
  };

  useEffect(() => {
    return () => {
      receiptRef.current.forEach(r => URL.revokeObjectURL(r.preview));
    };
  }, []);

  // ─── Submit ───────────────────────────────────────────

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current || loadError || !draftReady) return;
    if (!jobId) {
      toast({ title: "Job is required", description: "You must select a job before saving an expense.", variant: "destructive" });
      return;
    }
    if (!category) {
      toast({ title: "Category required", description: "Please select an expense category.", variant: "destructive" });
      return;
    }
    const amt = Number(amount);
    if (!amt || isNaN(amt) || amt <= 0) {
      toast({ title: "Invalid amount", description: "Please enter a valid amount greater than zero.", variant: "destructive" });
      return;
    }

    const vatNum = vatAmount.trim() === "" ? null : Number(vatAmount);
    if (vatNum != null && (!Number.isFinite(vatNum) || vatNum < 0 || vatNum >= amt)) {
      toast({
        title: "Check the VAT amount",
        description: "VAT on the receipt must be less than the total amount paid.",
        variant: "destructive",
      });
      return;
    }
    const supplierText = supplier.trim();
    // Blank stays unsent on a new expense; on an edit a cleared value is saved as empty.
    const extras = {
      ...(supplierText || hadExtras ? { supplier: supplierText || null } : {}),
      ...(vatNum != null || hadExtras ? { vat_amount: vatNum } : {}),
    };

    submitting.current = true;
    setSaving(true);
    // Hoisted so the catch block below can tell whether the expense row
    // itself was created during THIS call (state updates from setCreatedExpenseId
    // wouldn't be visible yet via the closure at this point).
    let expenseIdToUse = isEdit ? expenseId : createdExpenseId;
    let rowSaved = false;
    let remaining = [...receiptFiles];
    const checkpoint = async () => {
      if (!isEdit) {
        await saveDraftNow({ ...draftData, createdExpenseId: expenseIdToUse }, remaining).catch(() => {
          toast({ title: "Receipt retry state not saved locally", description: "Keep this page open until all receipts are saved.", variant: "destructive" });
        });
      }
    };
    try {
      const details = { date, time: time || null, amount: amt, category, label: label || null, notes: notes || null, ...extras };
      if (expenseIdToUse) {
        await updateExpense.mutateAsync({ id: expenseIdToUse, ...details });
      } else {
        const created = await createExpense.mutateAsync({ job_id: jobId, ...details });
        expenseIdToUse = created.id;
        setCreatedExpenseId(created.id);
      }
      rowSaved = true;
      if (remaining.length) await checkpoint();
      // Remove each successfully uploaded file from the pending list. A retry
      // only uploads files that remain, in either create or edit mode.
      for (const receipt of receiptFiles) {
        await uploadReceipt.mutateAsync({ expenseId: expenseIdToUse!, file: receipt.file, receiptId: receipt.id });
        URL.revokeObjectURL(receipt.preview);
        remaining = remaining.filter(r => r !== receipt);
        setReceiptFiles(remaining);
        await checkpoint();
      }

      toast({ title: "Saved", description: "Expense has been saved successfully." });
      hapticSuccess();
      await clearDraftAndNavigateBack();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      console.error("Failed to save expense", msg, err);
      if (!isEdit && rowSaved) await checkpoint();
      toast({
        title: "Save failed",
        description: rowSaved
          ? "Your expense was saved, but a receipt failed to upload. Tap Save again to retry."
          : (msg || "We couldn't save this expense. Please try again."),
        variant: "destructive",
      });
      hapticError();

    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const handleBack = () => {
    if (submitting.current || draftBusy) return;
    if (isEdit && receiptFiles.length) { setShowDraftDialog(true); return; }
    if (!isEdit) {
      const hasDraftChanges = category || amount || notes || receiptFiles.length > 0 || label || supplier || vatAmount || createdExpenseId || (jobId && !initialJobId);
      if (hasDraftChanges) {
        setShowDraftDialog(true);
        return;
      }
    }
    void clearDraftAndNavigateBack();
  };

  if (loadingExpense || !draftReady) {
    return (
      <div className="min-h-screen flex flex-col">
        <AppHeader title={isEdit ? "Edit Expense" : "New Expense"} showBack onBack={handleBack} />
        <main className="flex-1">
          <FormSkeleton fields={4} />
        </main>
        <BottomNav />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <AppHeader title={isEdit ? "Edit Expense" : "New Expense"} showBack onBack={handleBack} />
      <main className="flex-1 overflow-y-auto pb-24">
        <div className="max-w-lg lg:max-w-3xl mx-auto p-4 space-y-4">
          {loadError && <Card role="alert" className="p-4 space-y-3">
            <p>Unable to load this expense. No changes have been saved.</p>
            <Button type="button" variant="outline" onClick={() => window.location.reload()}>Try again</Button>
          </Card>}
          {!isEdit && !initialJobId && (
            <Card className="p-4 space-y-2">
              <Label htmlFor="expense-job-search">Find a job</Label>
              <Input id="expense-job-search" value={jobSearch} onChange={e => setJobSearch(e.target.value)} placeholder="Search reference or registration" disabled={!!createdExpenseId || saving} />
              <Label htmlFor="expense-job">Job (required)</Label>
              <select id="expense-job" className="w-full min-h-11 rounded-md border border-input bg-background px-3 text-base" value={jobId} disabled={jobsLoading || !!createdExpenseId || saving} onChange={e => { setSelectedJob(jobs.find(j => j.id === e.target.value) ?? null); setJobId(e.target.value); }}>
                <option value="">Select job</option>
                {selectedJob?.id === jobId && !jobs.some(j => j.id === jobId) && <option value={jobId}>{selectedJob.external_job_number ?? jobId.slice(0, 8)} · {selectedJob.vehicle_reg}</option>}
                {jobs.map(j =>
                  <option key={j.id} value={j.id}>{j.external_job_number || j.id.slice(0, 8)} · {j.vehicle_reg || "No registration"}</option>
                )}
              </select>
              {jobsLoading && <output className="block">Loading jobs…</output>}
              {jobsError && <Button type="button" variant="outline" onClick={() => void searchJobs(jobSearch)}>Unable to load jobs — retry</Button>}
              {!jobsLoading && !jobsError && jobs.length === 0 && <p className="text-sm text-muted-foreground">No jobs are available.</p>}
            </Card>
          )}
          {job && (
            <Card className="p-3 text-sm">
              <UKPlate reg={job.vehicle_reg} size="compact" />
              <p className="text-muted-foreground">
                {job.pickup_city} → {job.delivery_city}
              </p>
              {job.external_job_number && (
                <p className="text-xs text-muted-foreground mt-1">
                  Job ref: {job.external_job_number}
                </p>
              )}
            </Card>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <fieldset disabled={saving || loadError} className="space-y-4 min-w-0">
            <Card className="p-4 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="category">Category</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger id="category">
                    <SelectValue placeholder="Select category" />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPENSE_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="amount">Amount (£)</Label>
                  <Input id="amount" type="number" inputMode="decimal" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="date">Date</Label>
                  <Input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="time">Time (optional)</Label>
                  <Input id="time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="label">Label (optional)</Label>
                  <Input id="label" placeholder="e.g. Fuel in Leeds" value={label} onChange={(e) => setLabel(e.target.value)} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="supplier">Supplier (optional)</Label>
                  <Input id="supplier" placeholder="e.g. Shell M1 J28" value={supplier} onChange={(e) => setSupplier(e.target.value)} maxLength={80} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="vat-amount">VAT on receipt (£, optional)</Label>
                  <Input id="vat-amount" type="number" inputMode="decimal" step="0.01" min="0" value={vatAmount} onChange={(e) => setVatAmount(e.target.value)} />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="notes">Notes (optional)</Label>
                <Textarea id="notes" rows={3} placeholder="Anything helpful for accounts…" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
            </Card>

            <Card className="p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <p className="font-medium">Receipts</p>
                  <p className="text-xs text-muted-foreground">Add clear photos of your receipts for this expense.</p>
                </div>
                <div className="flex gap-2">
                  <Button type="button" size="icon" variant="outline" aria-label="Take a photo of a receipt" onClick={() => cameraInputRef.current?.click()}>
                    <Camera className="w-4 h-4" />
                  </Button>
                  {canUseGallery && (
                    <Button type="button" size="icon" variant="outline" aria-label="Add a receipt from your photos" onClick={() => fileInputRef.current?.click()}>
                      <ImagePlus className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>

              <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => handleFileSelect(e.target.files)} />
              <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={e => handleFileSelect(e.target.files)} />

              {existingReceipts.length > 0 && (
                <PhotoViewer
                  title="Existing receipts"
                  photos={existingReceipts.map((r) => ({ url: r.url, label: "Receipt" }))}
                />
              )}

              {receiptFiles.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {receiptFiles.map((r, i) => (
                    <div key={r.id} className="relative">
                      <img src={r.preview} alt={`Receipt ${i + 1}`} className="rounded-lg w-full aspect-square object-cover border border-border" />
                      <button type="button" onClick={() => handleRemoveNewReceipt(i)} className="absolute -top-2 -right-2 bg-destructive text-destructive-foreground rounded-full p-0.5">
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {scanning && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <ScanLine className="w-4 h-4 animate-pulse" />
                  <span>Scanning receipt…</span>
                </div>
              )}
            </Card>

            <div className="flex gap-3">
              <Button type="button" variant="outline" className="flex-1 min-h-[44px]" onClick={handleBack}>Cancel</Button>
              <Button type="submit" className="flex-1 min-h-[44px]" disabled={saving || loadError || (!initialJobId && !isEdit && (jobsLoading || jobsError))}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                {isEdit ? "Update" : "Save"}
              </Button>
            </div>
            </fieldset>
          </form>
        </div>
      </main>
      <BottomNav />

      {/* Draft dialog */}
      <Dialog open={showDraftDialog} onOpenChange={setShowDraftDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription>{isEdit ? "You have receipts which have not been uploaded. Continue editing to save them, or discard the pending changes." : "You have unsaved expense data. Would you like to keep it as a draft?"}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2">
            <Button variant="outline" disabled={draftBusy} onClick={() => void clearDraftAndNavigateBack()}>Discard</Button>
            {isEdit ? <Button onClick={() => setShowDraftDialog(false)}>Continue editing</Button> : <Button disabled={draftBusy} onClick={() => void keepDraft()}>Keep Draft</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

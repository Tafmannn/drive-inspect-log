/**
 * Command Palette (⌘K) for the Control Centre.
 * Searches navigation items and jobs by reg/ref.
 */
import { useState, useEffect, useCallback, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
} from "@/components/ui/command";
import { useControlNavigation } from "../hooks/useControlNavigation";
import { LayoutDashboard, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { NAV_ICONS } from "../config/navIcons";

function useJobSearch(input: string) {
  const query = input.trim().replace(/[^a-zA-Z0-9 -]/g, "").trim();
  return useQuery({
    queryKey: ["control", "commandPalette", "jobs", query],
    queryFn: async () => {
      if (query.length < 2) return [];
      const { data, error } = await supabase
        .from("jobs")
        .select("id, vehicle_reg, external_job_number, status, pickup_city, delivery_city")
        .eq("is_hidden", false)
        .or(`vehicle_reg.ilike.%${query}%,external_job_number.ilike.%${query}%`)
        .limit(5);
      if (error) throw error;
      return data ?? [];
    },
    enabled: query.length >= 2,
    staleTime: 10_000,
  });
}

export function CommandPalette({
  open,
  onOpenChange,
  placeholder = "Search pages, jobs by reg…",
  renderAnswers,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placeholder?: string;
  /** Extra results shown first, for example answers from today's plan. */
  renderAnswers?: (query: string, go: (path: string) => void) => ReactNode;
}) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const { data: jobs, isLoading, isError } = useJobSearch(search);

  // Same items as the sidebar: role- and feature-switch-filtered.
  let emptyMessage = "No results found.";
  if (isLoading) emptyMessage = "Searching jobs…";
  else if (isError) emptyMessage = "Job search unavailable.";
  const nav = useControlNavigation();
  const navItems = nav.flatMap((group) =>
    group.items.map((item) => ({
      ...item,
      groupLabel: group.label,
      Icon: NAV_ICONS[item.icon] ?? LayoutDashboard,
    }))
  );

  const handleSelect = useCallback(
    (path: string) => {
      onOpenChange(false);
      setSearch("");
      navigate(path);
    },
    [navigate, onOpenChange]
  );

  // Reset search on close
  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput
        placeholder={placeholder}
        value={search}
        onValueChange={setSearch}
      />
      <CommandList
        className={renderAnswers && cn(
          "[&:has([data-plan-answer])_[cmdk-empty]]:hidden",
          "[&_[cmdk-item][data-selected=true]]:bg-primary-soft [&_[cmdk-item][data-selected=true]]:text-foreground",
        )}
      >
        <CommandEmpty>{emptyMessage}</CommandEmpty>

        {renderAnswers?.(search, handleSelect)}

        <CommandGroup heading="Pages">
          {navItems.map((item) => (
            <CommandItem
              key={item.path}
              value={`${item.label} ${item.groupLabel}`}
              onSelect={() => handleSelect(item.path)}
            >
              <item.Icon className="mr-2 h-4 w-4 text-muted-foreground" />
              <span>{item.label}</span>
              <span className="ml-auto text-[10px] text-muted-foreground">
                {item.groupLabel}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>

        {jobs && jobs.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Jobs">
              {jobs.map((job) => (
                <CommandItem
                  key={job.id}
                  value={`${job.vehicle_reg} ${job.external_job_number ?? ""}`}
                  onSelect={() => handleSelect(`/jobs/${job.id}`)}
                >
                  <Search className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span className="font-mono text-xs">{job.vehicle_reg}</span>
                  {job.external_job_number && (
                    <span className="ml-2 text-[11px] text-muted-foreground">
                      {job.external_job_number}
                    </span>
                  )}
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    {job.pickup_city} → {job.delivery_city}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}

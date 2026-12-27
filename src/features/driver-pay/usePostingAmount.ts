import { useQuery } from "@tanstack/react-query";
import type { Json } from "@/integrations/supabase/types";
import { formatMinor, payRpc } from "./workspaceApi";

export interface PostingInputs { agreement_version_id: string; context: Record<string, Json> }

/**
 * What an approval would post: the server's own calculation, on the same agreement version and
 * saved inputs, without posting. Neither can change, so an answer stays right for those inputs.
 */
export function usePostingAmount(org: string, inputs: PostingInputs | null) {
  return useQuery({
    queryKey: ["driver-pay", org, "posting", inputs?.agreement_version_id, inputs?.context],
    enabled: !!inputs,
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      const amount = await payRpc("driver_pay_preview_agreement", { p_org_id: org, p_agreement_version_id: inputs!.agreement_version_id, p_context: inputs!.context });
      // An amount that isn't there must never pass for nothing to pay.
      if (formatMinor(amount) === "—") throw new Error("The server returned no amount.");
      return amount;
    },
  });
}

/** Puts the amount on the button that posts it. */
export const withAmount = (label: string, amount: ReturnType<typeof usePostingAmount>) => amount.data ? `${label} · ${formatMinor(amount.data)}` : label;

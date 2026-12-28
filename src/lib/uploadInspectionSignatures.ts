import { storageService } from "@/lib/storage";
import { isNetworkError } from "@/lib/submitQueue";

export async function uploadInspectionSignatures(
  jobId: string, type: string, driver: File | null, customer: File | null,
  offline: boolean,
) {
  if (!driver?.size || !customer?.size) {
    throw new Error("Could not prepare both signatures. Please check and sign again before submitting.");
  }

  const path = `jobs/${jobId}/signatures/${type}/${crypto.randomUUID()}`;
  let driverSigUrl: string | null = null;
  let customerSigUrl: string | null = null;
  if (!offline) {
    try {
      const first = await storageService.uploadImage(driver, path + "/driver");
      driverSigUrl = first.url?.trim() || null;
      const second = await storageService.uploadImage(customer, path + "/customer");
      customerSigUrl = second.url?.trim() || null;
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      // Keep any confirmed upload. Queue the remaining file even on a fast reconnect.
    }
  }
  return { driverSigUrl, customerSigUrl, needsRetry: !driverSigUrl || !customerSigUrl };
}

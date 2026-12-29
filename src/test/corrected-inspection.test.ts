import { describe, it, expect } from "vitest";
import type { JobWithRelations } from "@/lib/types";
import { correctionEvidence, prefillCorrection } from "@/features/inspection/correction";
import { INITIAL_INSPECTION_FORM, missingStandardPhotos, validateBeforeSubmit } from "@/features/inspection/inspectionFormConfig";
import { deriveEvidenceExceptions } from "@/features/attention/engine/exceptionEngine";

const common = {job_id:"j",run_id:"r",org_id:"org"};
const inspection = {...common,id:"i",type:"delivery",inspected_at:"2026-12-01",
  odometer:123,fuel_level_percent:0,customer_name:"Alex",notes:"Keep",driver_signature_url:"s",customer_signature_url:" "};
const photo = {...common,inspection_id:"i",type:"delivery_exterior_front",url:"stored"};
const job = {id:"j",current_run_id:"r",status:"delivery_in_progress",inspections:[inspection],
  photos:[photo,{...photo,run_id:"old"},{...photo,inspection_id:"other"},{...photo,archived_at:"now"},
    {...photo,damage_item_id:"d"},{...photo,type:"pickup_exterior_front"}],
  damage_items:[{inspection_id:"i",id:"d"},{inspection_id:"other"}]} as unknown as JobWithRelations;

describe("Same-run inspection corrections",()=>{
 it("counts saved evidence once without uploading it or reusing signatures",()=>{
  const saved=correctionEvidence(job,"delivery")!;
  expect(saved.photos).toHaveLength(1);
  expect(saved.damages).toHaveLength(1);
  const formState=prefillCorrection({...INITIAL_INSPECTION_FORM,driverName:"Pat",notes:"new draft"},saved);
  expect(formState).toMatchObject({odometer:"123",fuelLevel:"Empty",customerName:"Alex",notes:"new draft",standardPhotos:{},additionalPhotos:[],damages:[]});
  expect(missingStandardPhotos("delivery",formState,saved.keys)).not.toContain("Front");
  const ctx={formState,driverSigned:false,customerSigned:false,savedPhotos:saved.keys,savedDamageCount:1};
  expect(validateBeforeSubmit("delivery",ctx)).toEqual(["Driver signature","Customer signature"]);
  expect(validateBeforeSubmit("delivery",{...ctx,driverSigned:true,customerSigned:true})).toEqual([]);
 });
 it("does not copy prior-run or opposite-stage evidence into a fresh inspection",()=>{
  expect(correctionEvidence(job,"pickup")).toBeUndefined();
  expect(correctionEvidence({...job,status:"completed"},"delivery")).toBeUndefined();
  expect(correctionEvidence({...job,current_run_id:"new"} as JobWithRelations,"delivery")).toBeUndefined();
 });
 it("keeps the original collection checklist and requires a standard collection photo",()=>{
  const pickup={...inspection,type:"pickup",vehicle_condition:"clean",light_condition:"daylight",number_of_keys:"2"};
  const saved=correctionEvidence({...job,status:"pickup_in_progress",photos:[photo],inspections:[pickup]} as unknown as JobWithRelations,"pickup")!;
  const formState=prefillCorrection({...INITIAL_INSPECTION_FORM,driverName:"Pat"},saved);
  expect(formState).toMatchObject({vehicleCondition:"clean",lightCondition:"daylight",numberOfKeys:"2"});
  expect(validateBeforeSubmit("pickup",{formState,savedPhotos:saved.keys,savedDamageCount:1,driverSigned:true,customerSigned:true})).toEqual(["At least one pickup photo"]);
 });
 it("keeps delivery alerts until that stage is signed on the current run",()=>{
  const completed=[job] as unknown as Parameters<typeof deriveEvidenceExceptions>[0];
  const rows=[inspection,{...inspection,type:"pickup",customer_signature_url:"signed"},{...inspection,run_id:"old",customer_signature_url:"signed"}];
  expect(deriveEvidenceExceptions(completed,rows,[])).toMatchObject([{detail:"Delivery · missing customer signature"}]);
  expect(deriveEvidenceExceptions(completed,[...rows,{...inspection,customer_signature_url:"signed"}],[])).toEqual([]);
 });
});

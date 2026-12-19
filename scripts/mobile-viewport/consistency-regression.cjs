// Consistency regression: all network requests are restricted to local fixture servers.
const { chromium }=require("playwright");
const {setup,JOBS}=require("./mock.cjs");
const assert=require('node:assert/strict');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
const j=JOBS[0].id, e='55555555-5555-4555-8555-555555555555', user='default-admin';
const date=new Date().toISOString().slice(0,10);
const expense={id:e,job_id:j,category:'Fuel',amount:42.5,date,notes:'Fixture notes',label:'Fixture fuel',created_at:new Date().toISOString(),is_hidden:false};
(async()=>{
 // Run the existing fixture-only Vite server on :8080 with auth disabled
 // and VITE_SUPABASE_URL=http://fake-supabase.test. Install Playwright Chromium.
 const browser=await chromium.launch({headless:true});
 const result=[];
 for(const width of [390,1440]){
 const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},isMobile:width===390,hasTouch:width===390,serviceWorkers:'block'});
 await setup(ctx,{portal:'many'});
 let writes=[],allocations=0,receipts=[];
 await ctx.route(/fake-supabase\.test/, async route=>{
 const req=route.request(),url=new URL(req.url()),q=url.searchParams,obj=(req.headers()['accept']||'').includes('vnd.pgrst.object');
 const json=(data)=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data),headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-expose-headers':'content-range'}});
 const rows=(arr)=>json(obj?arr[0]||null:arr);
 if(req.method()==='OPTIONS')return route.fallback();
 if(url.pathname.includes('/storage/v1/object/sign/')&&req.method()==='POST')return json({signedURL:'/object/sign/profile-photos/avatar.png?token=fixture'});
 if(url.pathname.startsWith('/storage/')&&req.method()==='POST')return json({Key:'expense-receipts/fixture',Id:'fixture'});
 if(url.pathname.startsWith('/storage/'))return route.fulfill({status:200,contentType:'image/png',body:png,headers:{'access-control-allow-origin':'*'}});
 if(url.pathname==='/rest/v1/rpc/allocate_invoice_number'){allocations++;return json('AX26-1001');}
 if(url.pathname==='/rest/v1/user_profiles')return rows([{auth_user_id:user,profile_photo_path:'org/default-admin/avatar.png',role:'admin',account_status:'active'}]);
 if(url.pathname==='/rest/v1/expenses'){if(['POST','PATCH'].includes(req.method()))writes.push(req.method());return rows([expense]);}
 if(url.pathname==='/rest/v1/expense_receipts'){
  if(req.method()==='POST'){receipts.push(JSON.parse(req.postData()||'{}'));return json(null);}
  if(q.get('id'))return rows(receipts.filter(r=>q.get('id')==='eq.'+r.id));
  return rows([{id:'r1',expense_id:e,url:'http://fake-supabase.test/storage/v1/photo.png'},...receipts]);
 }
 return route.fallback();
 });
 const page=await ctx.newPage();
 await page.route('**/*',r=>['127.0.0.1','fake-supabase.test'].includes(new URL(r.request().url()).hostname)?r.fallback():r.abort());
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{ if(m.type()==='error'&&/Failed to save expense|Receipt/.test(m.text()))console.log('CONSOLE',m.text()) });
 const goto=async(p)=>{await page.goto('http://127.0.0.1:8080'+p+(p.includes('?')?'&':'?')+'admin=1',{waitUntil:'domcontentloaded',timeout:30000});};
 const record=(name)=>{result.push({name,width,pass:true});console.log('PASS',width,name)};
 try{
 await goto('/expenses/'+e+'/edit?jobId='+j);
 await page.getByAltText('Receipt',{exact:true}).first().click({timeout:20000});
 await page.getByRole('dialog').waitFor();
 assert.equal(writes.length,0);
 await page.getByLabel('Close photo').click();
 assert.equal(writes.length,0);record('Receipt viewer does not save');
 await page.locator('input[type=file][capture]').setInputFiles({name:'new.png',mimeType:'image/png',buffer:png});
 await page.getByRole('button',{name:'Update',exact:true}).click();
 await page.getByText('Expense has been saved successfully.').waitFor({timeout:10000});
 assert.equal(writes.length,1); assert.equal(receipts.length,1);record('Edit uploads added receipt');
 await goto('/expenses/new?jobId='+j);
 await page.locator('#amount').fill('35.50',{timeout:15000});
 await page.locator('#supplier').fill('Fixture supplier');
 await page.locator('#vat-amount').fill('5');
 await page.locator('input[type=file][capture]').setInputFiles({name:'draft.png',mimeType:'image/png',buffer:png});
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 await page.getByRole('button',{name:'Keep Draft',exact:true}).click();
 await page.getByRole('heading',{name:/Expenses for Job/}).waitFor({timeout:10000});
 await goto('/expenses/new?jobId='+j);
 await page.locator('#supplier').waitFor();
 assert.equal(await page.locator('#supplier').inputValue(),'Fixture supplier');
 assert.equal(await page.locator('#vat-amount').inputValue(),'5');
 await page.getByAltText('Receipt 1').waitFor(); record('Keep Draft restores values and receipt file');
 await goto('/expenses/new');
 await page.locator('#expense-job').waitFor({timeout:15000});
 await page.waitForFunction(()=>document.querySelector('#expense-job')?.options.length>1);
 await page.locator('#expense-job').selectOption(j);assert.equal(await page.locator('#expense-job').inputValue(),j);record('Global expense selects job');
 await goto('/invoice/new');await page.getByPlaceholder('Assigned on save').waitFor({timeout:15000});
 assert.equal(allocations,0);record('Opening invoice does not allocate number');
 await goto('/jobs');await page.getByRole('button',{name:/Call /}).first().click({timeout:15000});
 await page.getByRole('link',{name:'WhatsApp'}).waitFor();await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Navigate',exact:true}).first().click({timeout:10000});
 await page.getByRole('link',{name:'Waze'}).waitFor();await page.keyboard.press('Escape');record('Call and map choice dialogs');
 await page.locator('[data-axentra-brand-row] button[aria-label^=Profile] img').waitFor({timeout:10000});
 await goto('/control/drivers'); await page.locator('[data-axentra-brand-row] button[aria-label^=Profile] img').waitFor({timeout:10000}); record('Shared signed avatar across jobs and command center');
 await page.evaluate(id=>{sessionStorage.clear(); localStorage.setItem('axentra.draft.pickup:'+id,JSON.stringify({savedAt:new Date().toISOString(),data:{odometer:'123',fuelLevel:'Full',vehicleCondition:'Clean',lightCondition:'Good',numberOfKeys:'2',_currentStep:4}}));},j);
 await goto('/inspection/'+j+'/pickup');
 const restore=page.getByRole('button',{name:/Restore draft|Restore/i});if(await restore.isVisible({timeout:3000}).catch(()=>false))await restore.click();
 await page.getByText('Step 3 of 6 · Photos').waitFor({timeout:15000}); record('Legacy draft resumes at Photos');
 assert.deepEqual(errors,[]);record('No page exceptions');
 }catch(err){console.log('FAIL',width,err.message, 'url',page.url(), 'body', (await page.locator('body').innerText()).slice(0,500), 'writes',writes, 'receipts',receipts); result.push({width,pass:false,error:err.message}); }
 await ctx.close();
 }
 await browser.close();
 console.log(JSON.stringify(result));
 if(result.some(r=>!r.pass))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

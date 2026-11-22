import express from 'express';
import type { PlatformRequest } from '../auth.ts';
import { requireAuth, requireRoles } from '../auth.ts';
import { attendancePersistence, attendanceError } from '../attendancePersistence.ts';

export const attendanceRouter = express.Router();
attendanceRouter.use(requireAuth, requireRoles(['ORG_ADMIN','SUPER_ADMIN','TEACHER','STUDENT','PARENT']));
const staff = requireRoles(['ORG_ADMIN','SUPER_ADMIN','TEACHER']);
function failure(res: express.Response, error: unknown) {
  const domain=attendanceError(error);
  res.status(domain?.status ?? 500).json({ success:false,error:domain?.code ?? 'SERVER_ERROR' });
}
attendanceRouter.get('/sessions',async (req: PlatformRequest,res)=>{
  try { res.json({ success:true,data:await attendancePersistence.sessions(req.organization!.id,req.user!,req.query) }); }
  catch (error) { failure(res,error); }
});
attendanceRouter.post('/sessions',staff,async (req: PlatformRequest,res)=>{
  try { res.status(201).json({ success:true,data:await attendancePersistence.create(req.organization!.id,req.user!,req.body) }); }
  catch (error) { failure(res,error); }
});
attendanceRouter.get('/sessions/:id',async (req: PlatformRequest,res)=>{
  try { res.json({ success:true,data:await attendancePersistence.detail(req.organization!.id,req.user!,req.params.id) }); }
  catch (error) { failure(res,error); }
});
attendanceRouter.post('/sessions/:id/roll-call',staff,async (req: PlatformRequest,res)=>{
  try { res.json({ success:true,data:await attendancePersistence.complete(req.organization!.id,req.user!,req.params.id,req.body.records),message:'تم رصد سجل الحضور بنجاح' }); }
  catch (error) { failure(res,error); }
});
attendanceRouter.delete('/sessions/:id',staff,async (req: PlatformRequest,res)=>{
  try { await attendancePersistence.delete(req.organization!.id,req.user!,req.params.id); res.json({ success:true,message:'تم حذف جلسة التحضير' }); }
  catch (error) { failure(res,error); }
});
attendanceRouter.get('/',async (req: PlatformRequest,res)=>{
  try { res.json({ success:true,data:await attendancePersistence.records(req.organization!.id,req.user!,req.query) }); }
  catch (error) { failure(res,error); }
});
// Legacy callers complete a formal session through the same atomic path.
attendanceRouter.post('/',staff,async (req: PlatformRequest,res)=>{
  try { res.json({ success:true,data:await attendancePersistence.direct(req.organization!.id,req.user!,req.body) }); }
  catch (error) { failure(res,error); }
});
attendanceRouter.get('/student/:studentId',async (req: PlatformRequest,res)=>{
  try { res.json({ success:true,data:await attendancePersistence.summary(req.organization!.id,req.user!,req.params.studentId) }); }
  catch (error) { failure(res,error); }
});
attendanceRouter.get('/summary',async (req: PlatformRequest,res)=>{
  try {
    const studentId=req.user!.role==='STUDENT'?req.user!.id:req.query.studentId;
    if (studentId!==undefined && typeof studentId!=='string') return res.status(400).json({success:false,error:'INVALID_REFERENCE'});
    res.json({ success:true,data:await attendancePersistence.summary(req.organization!.id,req.user!,studentId) });
  } catch (error) { failure(res,error); }
});

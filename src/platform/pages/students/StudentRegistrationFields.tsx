import React from 'react';
import type { AcademicYear, Classroom } from '../../types';

export interface StudentRegistrationForm {
  fullName: string;
  email: string;
  nationalId: string;
  dateOfBirth: string;
  gender: string;
  bloodType: string;
  nationality: string;
  phone: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelationship: string;
  medicalConditions: string;
  allergies: string;
  specialDietaryNeeds: string;
  previousSchool: string;
  classroomId: string;
  academicYearId: string;
  giftedProgram: boolean;
}

interface StudentRegistrationFieldsProps {
  registerForm: StudentRegistrationForm;
  setRegisterForm: (form: StudentRegistrationForm) => void;
  classrooms: Classroom[];
  academicYears: AcademicYear[];
}

const renderRelationshipOptions = () => (
  <>
    <option value="FATHER">الأب</option>
    <option value="MOTHER">الأم</option>
    <option value="GUARDIAN">ولي أمر / وصي</option>
    <option value="OTHER">أخرى</option>
  </>
);

const renderGenderOptions = () => (
  <>
    <option value="MALE">ذكر</option>
    <option value="FEMALE">أنثى</option>
  </>
);

const renderBloodTypeOptions = () => (
  <>
    <option value="UNKNOWN">غير محددة</option>
    <option value="A+">A+</option>
    <option value="A-">A-</option>
    <option value="B+">B+</option>
    <option value="B-">B-</option>
    <option value="AB+">AB+</option>
    <option value="AB-">AB-</option>
    <option value="O+">O+</option>
    <option value="O-">O-</option>
  </>
);

const renderClassroomOptions = (classrooms: Classroom[]) => (
  <>
    <option value="">تسكين لاحقاً</option>
    {classrooms.map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ))}
  </>
);

const renderAcademicYearOptions = (academicYears: AcademicYear[]) => (
  <>
    <option value="">العام الحالي الافتراضي</option>
    {academicYears.map((y) => (
      <option key={y.id} value={y.id}>
        {y.name}
      </option>
    ))}
  </>
);

type RegistrationFields = Pick<StudentRegistrationFieldsProps, 'registerForm' | 'setRegisterForm'>;
const renderEmergencyContacts = ({ registerForm, setRegisterForm }: RegistrationFields) => (
  <div className="pt-2 border-t border-slate-800">
    <h4 className="font-bold text-slate-200 mb-2">جهة الاتصال للطوارئ *</h4>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div>
        <label className="block text-slate-400 mb-1">اسم ولي الأمر / جهة الطوارئ *</label>
        <input
          type="text"
          required
          placeholder="مثال: زياد الغامدي (الأب)"
          value={registerForm.emergencyContactName}
          onChange={(e) => setRegisterForm({ ...registerForm, emergencyContactName: e.target.value })}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
        />
      </div>
      <div>
        <label className="block text-slate-400 mb-1">رقم الهاتف للطوارئ *</label>
        <input
          type="text"
          required
          placeholder="+96650XXXXXXX"
          value={registerForm.emergencyContactPhone}
          onChange={(e) => setRegisterForm({ ...registerForm, emergencyContactPhone: e.target.value })}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
        />
      </div>
      <div>
        <label className="block text-slate-400 mb-1">صلة القرابة</label>
        <select
          value={registerForm.emergencyContactRelationship}
          onChange={(e) => setRegisterForm({ ...registerForm, emergencyContactRelationship: e.target.value })}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
        >
          {renderRelationshipOptions()}
        </select>
      </div>
    </div>
  </div>
);
const renderMedicalCare = ({ registerForm, setRegisterForm }: RegistrationFields) => (
  <div className="pt-2 border-t border-slate-800">
    <h4 className="font-bold text-slate-200 mb-2">الرعاية الصحية والموهبة</h4>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div>
        <label className="block text-slate-400 mb-1">الحالات الصحية أو الأمراض المزمنة</label>
        <input
          type="text"
          placeholder="لا توجد"
          value={registerForm.medicalConditions}
          onChange={(e) => setRegisterForm({ ...registerForm, medicalConditions: e.target.value })}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
        />
      </div>
      <div>
        <label className="block text-slate-400 mb-1">الحساسية والمحاذير</label>
        <input
          type="text"
          placeholder="حساسية الفول السوداني..."
          value={registerForm.allergies}
          onChange={(e) => setRegisterForm({ ...registerForm, allergies: e.target.value })}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
        />
      </div>
    </div>

    <div className="mt-3 flex items-center gap-2">
      <input
        type="checkbox"
        id="giftedCheck"
        checked={registerForm.giftedProgram}
        onChange={(e) => setRegisterForm({ ...registerForm, giftedProgram: e.target.checked })}
        className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500/30"
      />
      <label htmlFor="giftedCheck" className="text-slate-300 font-medium cursor-pointer">
        تسجيل الطالب في برامج رعاية الموهوبين والتفوق
      </label>
    </div>
  </div>
);
export const StudentRegistrationFields = (props: StudentRegistrationFieldsProps) => {
  const { registerForm, setRegisterForm, classrooms, academicYears } = props;
  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-slate-400 mb-1 font-medium">الاسم الثلاثي للطالب *</label>
          <input
            type="text"
            required
            placeholder="مثال: طارق زياد الغامدي"
            value={registerForm.fullName}
            onChange={(e) => setRegisterForm({ ...registerForm, fullName: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1 font-medium">البريد الإلكتروني الأكاديمي *</label>
          <input
            type="email"
            required
            placeholder="tariq@school.edu.sa"
            value={registerForm.email}
            onChange={(e) => setRegisterForm({ ...registerForm, email: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-slate-400 mb-1 font-medium">رقم الهوية الوطنية / الإقامة *</label>
          <input
            type="text"
            required
            placeholder="10XXXXXXXX"
            value={registerForm.nationalId}
            onChange={(e) => setRegisterForm({ ...registerForm, nationalId: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1 font-medium">تاريخ الميلاد *</label>
          <input
            type="date"
            required
            value={registerForm.dateOfBirth}
            onChange={(e) => setRegisterForm({ ...registerForm, dateOfBirth: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="block text-slate-400 mb-1 font-medium">الجنس *</label>
          <select
            value={registerForm.gender}
            onChange={(e) => setRegisterForm({ ...registerForm, gender: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
          >
            {renderGenderOptions()}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-slate-400 mb-1 font-medium">فصيلة الدم</label>
          <select
            value={registerForm.bloodType}
            onChange={(e) => setRegisterForm({ ...registerForm, bloodType: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
          >
            {renderBloodTypeOptions()}
          </select>
        </div>
        <div>
          <label className="block text-slate-400 mb-1 font-medium">الشعبة الدراسية (الصف)</label>
          <select
            value={registerForm.classroomId}
            onChange={(e) =>
              setRegisterForm({
                ...registerForm,
                classroomId: e.target.value,
                academicYearId: e.target.value ? registerForm.academicYearId : '',
              })
            }
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
          >
            {renderClassroomOptions(classrooms)}
          </select>
        </div>
        <div>
          <label className="block text-slate-400 mb-1 font-medium">العام الدراسي</label>
          <select
            value={registerForm.academicYearId}
            disabled={!registerForm.classroomId}
            onChange={(e) => setRegisterForm({ ...registerForm, academicYearId: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
          >
            {renderAcademicYearOptions(academicYears)}
          </select>
        </div>
      </div>

      {renderEmergencyContacts(props)}
      {renderMedicalCare(props)}
    </>
  );
};

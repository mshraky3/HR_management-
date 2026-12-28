/** Data of the assignment decision ("قرار تكليف") on the certificates page. */

export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

/** The qualification year that `date` falls in; a new one starts in August. */
export const academicYearOf = (date = today()) => {
  const [year, month] = date.split('-').map(Number);
  const from = month >= 8 ? year : year - 1;
  return `${from}-${from + 1}`;
};

export const emptyAssignment = () => ({
  gender: 'male', profession: '', target_branch: '', city: '',
  academic_year: academicYearOf(), decision_number: '', decision_date: today(),
});

/** What the employee record gives the decision. */
export const assignmentFromEmployee = (employee) => {
  const gender = String(employee.gender || '').trim().toLowerCase();
  return {
    gender: gender === 'f' || /female|أنث|انث/.test(gender) ? 'female' : 'male',
    profession: employee.occupation || employee.job_title || '',
    decision_number: '',
  };
};

/** Arabic names of the empty fields. */
export const missingAssignmentFields = (data) => [
  ['city', 'مدينة التكليف'],
  ['academic_year', 'العام التأهيلي'],
  ['decision_date', 'تاريخ القرار'],
].filter(([key]) => !String(data[key] || '').trim()).map(([, label]) => label);


export const networkCases = Object.freeze(Object.fromEntries([
  ['P-01', 1,   10],
  ['P-02', 1.5, 10],
  ['P-03', 2,   10.25],
  ['P-04', 2.5, 10.5],
  ['P-05', 3,   11],
  ['P-06', 4,   11.25],
  ['P-07', 5,   12],
].map(([id, velocity_m_s, reference_pressure_mpa]) => [id,Object.freeze({velocity_m_s,reference_pressure_mpa})])));

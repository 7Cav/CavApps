//Maps the value from our departmentCrests Set to a file image. The code that draws will be adding .png to the filename
export const DEPARTMENT_CREST_IMAGES = Object.freeze({
  S1: "s1",
  S2: "s2",
  S3: "s3",
  S5: "s5",
  S6: "s6",
  S7: "s7",
  GENERAL: "general",
  WAG: "wag",
  MP: "mp",
  ODS: "ods",
  NCOA: "ncoa",
  RRD: "rrd",
  RTC: "rtc",
  ROO: "roo",
  JAG: "jag",
});

//Literal definition of our department crests. Entries should only be one of these.
export const DEPARTMENT_CRESTS = [
  {
    crestName: "S1",
    crestImage: DEPARTMENT_CREST_IMAGES.S1,
  },
  {
    crestName: "S2",
    crestImage: DEPARTMENT_CREST_IMAGES.S2,
  },
  {
    crestName: "S3",
    crestImage: DEPARTMENT_CREST_IMAGES.S3,
  },
  {
    crestName: "S5",
    crestImage: DEPARTMENT_CREST_IMAGES.S5,
  },
  {
    crestName: "S6",
    crestImage: DEPARTMENT_CREST_IMAGES.S6,
  },
  {
    crestName: "S7",
    crestImage: DEPARTMENT_CREST_IMAGES.S7,
  },
  {
    crestName: "General",
    crestImage: DEPARTMENT_CREST_IMAGES.GENERAL,
  },
  {
    crestName: "WAG",
    crestImage: DEPARTMENT_CREST_IMAGES.WAG,
  },
  {
    crestName: "MP",
    crestImage: DEPARTMENT_CREST_IMAGES.MP,
  },
  {
    crestName: "ODS",
    crestImage: DEPARTMENT_CREST_IMAGES.ODS,
  },
  {
    crestName: "NCOA",
    crestImage: DEPARTMENT_CREST_IMAGES.NCOA,
  },
  {
    crestName: "RRD",
    crestImage: DEPARTMENT_CREST_IMAGES.RRD,
  },
  {
    crestName: "RTC",
    crestImage: DEPARTMENT_CREST_IMAGES.RTC,
  },
  {
    crestName: "ROO",
    crestImage: DEPARTMENT_CREST_IMAGES.ROO,
  },
  {
    crestName: "JAG",
    crestImage: DEPARTMENT_CREST_IMAGES.JAG,
  },
];

//Sometimes we have extrenuating billets which require manual definition.
export const DEPARTMENT_CREST_TITLE_EXCEPTIONS = [
  {
    positionTitle: "Regimental Technical Aide", //Technical Aides remove the ability for us to assume that "Regimental" = general
    alias: "S6",
  },
  {
    positionTitle: "Regimental Commanding Officer",
    alias: "General",
  },
  {
    positionTitle: "Regimental Executive Officer",
    alias: "General",
  },
  {
    positionTitle: "Regimental Chief of Staff",
    alias: "General",
  },
  {
    positionTitle: "Regimental Deputy Chief of Staff",
    alias: "General",
  },
  {
    positionTitle: "Regimental Security Operations Officer",
    alias: "General",
  },
  {
    positionTitle: "Regimental Information Management Officer",
    alias: "General",
  },
  {
    positionTitle: "Regimental Finance Officer",
    alias: "General",
  },
  {
    positionTitle: "Regimental Command Sergeant Major",
    alias: "General",
  },
];

export const DEPARTMENT_CREST_REGEX =
  /(WAG|MP|ODS|NCOA|RRD|RTC|ROO|JAG|[S]+\d+)\b/i;

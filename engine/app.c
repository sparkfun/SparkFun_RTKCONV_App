/*------------------------------------------------------------------------------
* app.c : interface between the SparkFun RTKCONV App (JavaScript) and RTKLIB
*
* app_reset() sets the RTKCONV default options (as PyRTKLIB default_rnxopt()),
* app_set() changes one option, app_convert() runs convrnx().
*
* Copyright (c) 2026 SparkFun Electronics. BSD 2-Clause, see LICENSE.md.
*-----------------------------------------------------------------------------*/
#include <emscripten.h>
#include <sys/stat.h>
#include "rtklib.h"

#define NOUTFILE 9
#define IOBUFF   (1<<20)        /* stdio buffer size (bytes) */
#define TRACEFILE "/trace"      /* RTKLIB trace, for the log file in the Zip */
#define MAXTRACE (20<<20)       /* trace stops at this size (bytes) */

static rnxopt_t opt;
static char ofile[NOUTFILE][1024];
static char lastmsg[1024];      /* last status message */

/* pass a progress message to JavaScript. Messages hold times and counts only */
EM_JS(void, js_showmsg, (const char *msg), {
    if (Module['onProgress']) Module['onProgress'](UTF8ToString(msg));
});

/* RTKLIB calls this to report its status. return: 1 to abort. The app aborts by
 * terminating the worker, so this always returns 0 */
extern int showmsg(const char *format, ...)
{
    static double tlast=0.0;
    struct stat st;
    char buff[1024];
    va_list arg;
    double t;

    va_start(arg,format);
    vsnprintf(buff,sizeof(buff),format,arg);
    va_end(arg);
    if (!*buff) return 0;
    strcpy(lastmsg,buff);

    /* "scanning: ..." and "2026/..: O=..." arrive thousands of times */
    t=emscripten_get_now();
    if ((strstr(buff,"scanning")||strstr(buff,": "))&&!strstr(buff,"file")&&
        !strstr(buff,"error")&&t-tlast<100.0) return 0;
    tlast=t;
    if (gettracelevel()>0&&!stat(TRACEFILE,&st)&&st.st_size>MAXTRACE) {
        trace(1,"the log is too long, so it stops here\n");
        tracelevel(0);
    }
    js_showmsg(buff);
    return 0;
}
extern void settspan(gtime_t ts, gtime_t te) {}
extern void settime(gtime_t time) {}

/* fopen() with a large buffer: each read of an input file is a call into the
 * browser's file reader, which is slow for the default 1 kB blocks */
static struct {FILE *fp; char *buff;} iobuff[64];

extern FILE *__real_fopen(const char *path, const char *mode);
extern int   __real_fclose(FILE *fp);

extern FILE *__wrap_fopen(const char *path, const char *mode)
{
    /* RTKLIB opens its trace file again at midnight, which must not clear it */
    FILE *fp=__real_fopen(path,strcmp(path,TRACEFILE)?mode:"a");
    int i;

    for (i=0;fp&&i<64;i++) {
        if (iobuff[i].fp) continue;
        if (!iobuff[i].buff&&!(iobuff[i].buff=(char *)malloc(IOBUFF))) break;
        iobuff[i].fp=fp;
        setvbuf(fp,iobuff[i].buff,_IOFBF,IOBUFF);
        break;
    }
    return fp;
}
extern int __wrap_fclose(FILE *fp)
{
    int i,stat=__real_fclose(fp);

    for (i=0;i<64;i++) if (iobuff[i].fp==fp) iobuff[i].fp=NULL;
    return stat;
}
/* set default options -------------------------------------------------------*/
EMSCRIPTEN_KEEPALIVE void app_reset(void)
{
    rnxopt_t opt0={{0}};
    int i;

    opt=opt0;
    opt.rnxver=304;
    opt.navsys=SYS_GPS|SYS_GLO|SYS_GAL|SYS_QZS|SYS_SBS|SYS_CMP|SYS_IRN;
    opt.obstype=OBSTYPE_ALL;
    opt.freqtype=FREQTYPE_ALL;
    opt.ttol=0.005;
    opt.trtcm=utc2gpst(timeget());
    strcpy(opt.staid,"0000");
    strcpy(opt.prog,"RTKCONV App " PATCH_LEVEL);
    for (i=0;i<RNX_NUMSYS;i++) {
        memset(opt.mask[i],'1',MAXCODE);
        opt.mask[i][MAXCODE]='\0';
    }
    for (i=0;i<NOUTFILE;i++) ofile[i][0]='\0';
}
/* set strings, numbers and times --------------------------------------------*/
static int setstr_(char *dst, size_t size, const char *val)
{
    snprintf(dst,size,"%s",val);
    return 1;
}
static int settime_(gtime_t *t, const char *val)
{
    char s[64];
    int i;

    snprintf(s,sizeof(s),"%s",val);
    for (i=0;s[i];i++) if (strchr("/:-",s[i])) s[i]=' ';
    return !str2time(s,0,(int)strlen(s),t);
}
/* set one option --------------------------------------------------------------
* args   : char *key   I   option name
*          int   idx   I   index, for options with more than one value
*          char *val   I   value
* return : status (1:ok,0:unknown option or invalid value)
*-----------------------------------------------------------------------------*/
EMSCRIPTEN_KEEPALIVE int app_set(const char *key, int idx, const char *val)
{
#define STR(name,field) if (!strcmp(key,name)) return setstr_(opt.field,sizeof(opt.field),val);
#define STRN(name,field,n) if (!strcmp(key,name)&&idx>=0&&idx<(n)) \
                               return setstr_(opt.field[idx],sizeof(opt.field[idx]),val);
#define INT(name,field) if (!strcmp(key,name)) {opt.field=atoi(val); return 1;}
#define DBL(name,field) if (!strcmp(key,name)) {opt.field=atof(val); return 1;}
#define DBLN(name,field,n) if (!strcmp(key,name)&&idx>=0&&idx<(n)) {opt.field[idx]=atof(val); return 1;}
#define TIME(name,field) if (!strcmp(key,name)) return settime_(&opt.field,val);
    char buff[4096],*p,*q;
    int sat;

    TIME("ts",ts) TIME("te",te) TIME("trtcm",trtcm)
    DBL("tint",tint) DBL("tunit",tunit) DBL("ttol",ttol)
    INT("rnxver",rnxver) INT("navsys",navsys) INT("obstype",obstype) INT("freqtype",freqtype)
    INT("outiono",outiono) INT("outtime",outtime) INT("outleaps",outleaps)
    INT("autopos",autopos) INT("phshift",phshift) INT("halfcyc",halfcyc)
    INT("sortsats",sortsats) INT("sep_nav",sep_nav)
    STR("staid",staid) STR("runby",runby) STR("marker",marker) STR("markerno",markerno)
    STR("markertype",markertype) STR("rcvopt",rcvopt)
    STRN("name",name,2) STRN("rec",rec,3) STRN("ant",ant,3)
    DBLN("apppos",apppos,3) DBLN("antdel",antdel,3)

    if (!strcmp(key,"mask")&&idx>=0&&idx<RNX_NUMSYS&&strlen(val)==MAXCODE&&
        strspn(val,"01")==MAXCODE) {
        strcpy(opt.mask[idx],val);
        return 1;
    }
    if (!strcmp(key,"comment")) return *val?rnxcomment(&opt,"%s",val):1;
    if (!strcmp(key,"ofile")&&idx>=0&&idx<NOUTFILE) {
        return setstr_(ofile[idx],sizeof(ofile[idx]),val);
    }
    if (!strcmp(key,"exsats")) {
        snprintf(buff,sizeof(buff),"%s",val);
        for (p=strtok_r(buff," ,",&q);p;p=strtok_r(NULL," ,",&q)) {
            if ((sat=satid2no(p))) opt.exsats[sat-1]=1;
        }
        return 1;
    }
    return 0;
}
/* convert ---------------------------------------------------------------------
* args   : int   level  I   RTKLIB trace level (0:none,2:errors and warnings,3:all messages)
*-----------------------------------------------------------------------------*/
EMSCRIPTEN_KEEPALIVE int app_convert(int format, const char *infile, int level)
{
    char *files[NOUTFILE];
    int i,stat;

    for (i=0;i<NOUTFILE;i++) files[i]=ofile[i];
    if (level>0) {
        traceopen(TRACEFILE);
        tracelevel(level);
    }
    stat=convrnx(format,&opt,infile,files);
    tracelevel(0);
    traceclose();
    return stat;
}
/* first (0) and last (1) observation time -----------------------------------*/
EMSCRIPTEN_KEEPALIVE const char *app_time(int last)
{
    static char s[64];
    gtime_t t=last?opt.tend:opt.tstart;

    *s='\0';
    if (t.time) time2str(t,s,0);
    return s;
}
/* last status message: the time and the message counts, or what went wrong --*/
EMSCRIPTEN_KEEPALIVE const char *app_lastmsg(void) {return lastmsg;}

/* RINEX obs code of a signal mask column ("" if none) -----------------------*/
EMSCRIPTEN_KEEPALIVE const char *app_code(int i)
{
    return code2obs((uint8_t)(i+1));
}
EMSCRIPTEN_KEEPALIVE int app_maxcode(void) {return MAXCODE;}

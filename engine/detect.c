/*------------------------------------------------------------------------------
* detect.c : recognize the format of a log from its contents
*
* Feeds the start of the log to each of RTKLIB's decoders, a byte at a time, and
* picks the one that decodes it. A decoder's return value can't decide this alone:
* the right decoder returns -1 for a damaged message, and the wrong ones mostly
* return 0. So this counts the observation epochs that a decoder finds, and the
* bytes in the messages that pass its checks.
*
* Copyright (c) 2026 SparkFun Electronics. BSD 2-Clause, see LICENSE.md.
*-----------------------------------------------------------------------------*/
#include <emscripten.h>
#include "rtklib.h"

#define MINBYTES 0.1  /* min part of the log in valid messages, if it has no observations */

static const int formats[]={
    STRFMT_RTCM3,STRFMT_RTCM2,STRFMT_UBX,STRFMT_SEPT,STRFMT_UNICORE,STRFMT_OEM4,STRFMT_SBP,
    STRFMT_CRES,STRFMT_STQ,STRFMT_JAVAD,STRFMT_BINEX,STRFMT_RT17,STRFMT_NVS
};
/* RINEX: "RINEX VERSION / TYPE" in column 61 of a line near the start -------*/
static int is_rinex(const uint8_t *buff, int n)
{
    static const char label[]="RINEX VERSION / TYPE";
    int i,col;

    for (i=col=0;i<n&&i<4096;i++) {
        if (buff[i]=='\n') col=0;
        else if (++col==60&&i+(int)sizeof(label)<=n&&
                 !memcmp(buff+i+1,label,sizeof(label)-1)) return 1;
    }
    return 0;
}
/* decode with one format ------------------------------------------------------
* args   : int    *nobs  O   observation epochs
* return : bytes in valid messages. 0 for NVS, whose messages have no checksum
*-----------------------------------------------------------------------------*/
static double try_format(int format, const uint8_t *buff, int n, int *nobs)
{
    static rtcm_t rtcm,rtcm0;
    static raw_t raw,raw0;
    int i,len,ret,isrtcm=format==STRFMT_RTCM2||format==STRFMT_RTCM3;
    double bytes=0.0;
    char *msg=isrtcm?rtcm.msgtype:raw.msgtype,*p;

    *nobs=0;
    if (isrtcm) {
        rtcm=rtcm0;
        if (!init_rtcm(&rtcm)) return 0.0;
        rtcm.time=utc2gpst(timeget());
        rtcm.outtype=1;
    }
    else {
        raw=raw0;
        if (!init_raw(&raw,format)) return 0.0;
        raw.outtype=1;
    }
    for (i=0;i<n;i++) {
        /* with outtype set, decoders describe each valid message: "UBX RXM-RAWX  (1234): ..." */
        *msg='\0';
        if      (format==STRFMT_RTCM2) ret=input_rtcm2(&rtcm,buff[i]);
        else if (format==STRFMT_RTCM3) ret=input_rtcm3(&rtcm,buff[i]);
        else ret=input_raw(&raw,format,buff[i]);

        if (ret==1) (*nobs)++;
        if (*msg&&(p=strchr(msg,'('))&&sscanf(p,"(%d",&len)==1&&len>0) bytes+=len;
    }
    if (isrtcm) free_rtcm(&rtcm); else free_raw(&raw);
    return bytes;
}
/* recognize the format --------------------------------------------------------
* args   : uint8_t *buff I   start of the log
*          int     n     I   number of bytes
* return : format (STRFMT_???), -1: not recognized
*-----------------------------------------------------------------------------*/
EMSCRIPTEN_KEEPALIVE int app_detect(const uint8_t *buff, int n)
{
    double bytes,best=0.0;
    int i,nobs,obs=0,format=-1;

    if (is_rinex(buff,n)) return STRFMT_RINEX;

    for (i=0;i<(int)(sizeof(formats)/sizeof(*formats));i++) {
        bytes=try_format(formats[i],buff,n,&nobs);

        /* one epoch can be chance if the messages have no checksum */
        if (formats[i]==STRFMT_NVS&&nobs<2) nobs=0;
        if (nobs==0&&bytes<=n*MINBYTES) continue;

        /* a log can hold more than one format, such as RTCM 3 in a u-blox log.
         * Observations come first, then the format with most of the data */
        if (format<0||(nobs>0)>obs||((nobs>0)==obs&&bytes>best)) {
            format=formats[i]; best=bytes; obs=nobs>0;
        }
    }
    return format;
}

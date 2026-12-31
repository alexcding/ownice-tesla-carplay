// Each simulator owns an isolated, contiguous set of six loopback ports.
const web=Number(process.env.SIM_WEB_PORT || 29305);
if(!Number.isInteger(web) || web<1029 || web>65535) throw Error("Invalid SIM_WEB_PORT");
module.exports={web,rtp:web-5,video:web-4,receiver:web-3,cast:web-2,audio:web-1};

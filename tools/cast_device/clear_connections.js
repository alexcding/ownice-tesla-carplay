  async function clearConnections(){
    const leaf=pin&&currentLeaf(pin,Date.now()/1000);
    if(!leaf)throw Error("Offline");
    const host=leaf!==pin?"cast-"+leaf.expires+".zbox.link":"3.3.3.3";
    const value=Uint8Array.from(leaf.sha256.match(/../g),n=>parseInt(n,16));
    const transport=new WebTransport("https://"+host+":19441/connections",{
      serverCertificateHashes:[{algorithm:"sha-256",value}]
    });
    transport.closed.catch(()=>{});
    const timer=setTimeout(()=>transport.close(),16000);
    try{
      await transport.ready;
      const stream=await transport.createBidirectionalStream();
      const writer=stream.writable.getWriter();
      await writer.write(new TextEncoder().encode("clear-connection-history\n"));
      const reply=await new Response(stream.readable).text();
      if(reply!=="cleared\n")throw Error("Clear failed");
      await writer.close();
    }finally{clearTimeout(timer);transport.close()}
  }

      if(usb!==undefined){
        summary.push(["USB unknown","USB detached or starting","USB configured","USB suspended"][usb],
          ll==="1"?"IPv6 link active":"No IPv6 link",
          display==="1"?"Display connected":"Display offline",
          trial==="1"?"Bluetooth retry patch loaded":"Stock Bluetooth");
        if(low==="1")summary.push("Low memory");
      }

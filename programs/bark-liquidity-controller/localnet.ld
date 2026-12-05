PHDRS { code PT_LOAD FLAGS(5); data PT_LOAD FLAGS(4); dynamic PT_DYNAMIC; }
SECTIONS {
  . = SIZEOF_HEADERS;
  .text : { *(.text*) } :code
  .rodata : { *(.rodata*) } :data
  .dynamic : { *(.dynamic) } :data :dynamic
  .dynsym : { *(.dynsym) } :data
  .dynstr : { *(.dynstr) } :data
  .rel.dyn : { *(.rel.dyn) } :data
  /DISCARD/ : { *(.comment) *(.gnu.hash) *(.hash) *(.eh_frame*) }
}

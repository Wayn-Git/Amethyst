import React from 'react'

/* The Nova crystal used by the phone splash and onboarding designs.
   The three paths are the supplied mark, drawn in its own 434 x 494 box.
   Keep the shape and the two facet opacities; they are the identity. */
export default function NovaMark({ size = 84, className = '', style = {}, title = 'Nova' }) {
  return (
    <svg
      width={size}
      height={Math.round(size * (494 / 434))}
      viewBox="78 78 434 494"
      fill="currentColor"
      className={className}
      style={{ display: 'block', flex: 'none', ...style }}
      role="img"
      aria-label={title}
      focusable="false"
    >
      <path d="M295 80L405 183 310 515H283L185 183z" />
      <path opacity=".78" d="M100 230l80 18 75 239-97-99-78-20zM490 230l-80 18-73 239 98-99 75-20z" />
      <path opacity=".55" d="M82 402h76l125 113h27l125-113h73L295 570z" />
    </svg>
  )
}

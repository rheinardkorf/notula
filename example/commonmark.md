# ATX heading 1

## ATX heading 2

### ATX heading 3

#### ATX heading 4

##### ATX heading 5

###### ATX heading 6

Setext heading 1
================

Setext heading 2
----------------

A paragraph with a soft
line break, and a hard break with two spaces  
here, and a backslash hard break\
here.

Thematic breaks:

***
---
___

    indented code block (four spaces)
    second line

```python
# fenced code with an info string
def greet(name):
    return f"hello {name}"  # comment
```

~~~
tilde fence
~~~

<div>
An HTML block.
</div>

> A block quote with **strong** text.
>
> > A nested quote.

- tight bullet item
- another item
  - nested item
    1. nested ordered

1. loose ordered item

2. second loose item, with a paragraph:

   continuation paragraph inside the item.

7) ordered with paren and a start number

* star bullet
+ plus bullet

Inlines: \*escaped\*, entities &amp; &copy; &#35; &#x22;, `code span`, *emphasis*, _emphasis_, **strong**, __strong__, ***both***, ~~strikethrough~~.

Links: [inline](https://example.com "title"), [reference][ref], [collapsed][], [shortcut], <https://example.com/autolink>, <mail@example.com>, and a bare https://example.com/extended URL.

Inline image ![tiny](files/test-image.png) and raw HTML <kbd>Ctrl</kbd>+<kbd>C</kbd>.

![Block image](files/test-image.png)

| Column A | Column B | Right |
|----------|:--------:|------:|
| one      | two      | 3     |
| four     | five     | 6     |

- [ ] task open
- [x] task done

[ref]: https://example.com/ref
[collapsed]: https://example.com/collapsed
[shortcut]: https://example.com/shortcut
